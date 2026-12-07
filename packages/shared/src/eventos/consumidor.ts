// Consumidor genérico de RabbitMQ con la topología de la Fase 4: cola principal, sala de espera
// (reintento con TTL) y DLQ. Antes cada servicio copiaba estas ~170 líneas; ahora se configuran.
import { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import amqp, { Channel, ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import type { ResultadoValidacion } from '../contract-validator';
import { consumirConTraza } from '../observabilidad/amqp';
import { marcarErrorActual } from '../observabilidad/telemetria';

export const EXCHANGE_EVENTOS = 'delivery.events';

/** Headers que agrega RabbitMQ al mover un mensaje entre colas; no se copian al reprogramarlo. */
const HEADERS_DEL_BROKER = ['x-death', 'x-first-death-exchange', 'x-first-death-queue', 'x-first-death-reason'];

/** Por qué un mensaje terminó en la DLQ (contracts/events/operaciones.asyncapi.yaml, `x-motivo`). */
export type MotivoFalla = 'JSON_INVALIDO' | 'EVENTO_DESCONOCIDO' | 'FUERA_DE_CONTRATO' | 'REINTENTOS_AGOTADOS';
export const MOTIVOS_FALLA: readonly MotivoFalla[] = ['JSON_INVALIDO', 'EVENTO_DESCONOCIDO', 'FUERA_DE_CONTRATO', 'REINTENTOS_AGOTADOS'];
/** `x-error` se recorta: un error enorme no debe inflar cada mensaje de la DLQ. */
export const MAX_ERROR_DLQ = 2000;

/**
 * La nota del cartero: los headers con que un mensaje llega a la DLQ (Fase 16). Sin los del broker ni `x-intentos`
 * del reintento; con el motivo, el error, la cola donde falló, cuándo y cuántas veces.
 */
export function headersDeFalla(
  originales: Record<string, unknown> | undefined,
  falla: { motivo: MotivoFalla; error: string; cola: string; intentos: number; ahora?: Date },
): Record<string, unknown> {
  const headers = { ...originales };
  for (const h of HEADERS_DEL_BROKER) delete headers[h];
  return {
    ...headers,
    'x-motivo': falla.motivo,
    'x-error': falla.error.slice(0, MAX_ERROR_DLQ),
    'x-cola-origen': falla.cola,
    'x-fallo-en': (falla.ahora ?? new Date()).toISOString(),
    'x-intentos': falla.intentos,
  };
}

export interface ManejadorEvento {
  /** Valida el sobre completo contra su esquema del contrato AsyncAPI. */
  validar: (evento: unknown) => ResultadoValidacion;
  /** Procesa el evento. Debe ser idempotente: RabbitMQ puede entregarlo más de una vez. */
  manejar: (evento: any) => Promise<void>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface OpcionesConsumidor {
  /** Nombre de la conexión (se ve en el panel de RabbitMQ) y del logger. */
  nombre: string;
  rabbitmqUrl: string;
  /** Cola principal. Se crean también `<cola>.reintento` y `<cola>.dlq`. */
  cola: string;
  /** Un manejador por `event_type`; la cola se enlaza a cada uno como routing key. */
  eventos: Record<string, ManejadorEvento>;
  prefetch?: number;
  reintentoMs?: number;
  maxIntentos?: number;
  reconexionMs?: number;
  /** Colas de versiones anteriores que hay que borrar (para que no acumulen eventos sin consumidor). */
  colasViejas?: string[];
}

/**
 * Declara (o confirma) el exchange, las tres colas y los enlaces. Idempotente: se llama en cada conexión.
 *
 *   delivery.events ──routing keys──► cola ──nack──► cola.dlq        (oficina de cartas sin destino)
 *                                      ▲
 *                     vence el TTL ────┘
 *                     cola.reintento  ◄── el consumidor deja aquí una copia ante una falla transitoria
 */
export async function declararTopologia(canal: Channel, op: Required<Pick<OpcionesConsumidor, 'cola' | 'reintentoMs'>> & Pick<OpcionesConsumidor, 'eventos' | 'colasViejas'>) {
  await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
  for (const vieja of op.colasViejas ?? []) await canal.deleteQueue(vieja);
  await canal.assertQueue(`${op.cola}.dlq`, { durable: true });
  await canal.assertQueue(`${op.cola}.reintento`, {
    durable: true,
    arguments: { 'x-message-ttl': op.reintentoMs, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': op.cola },
  });
  await canal.assertQueue(op.cola, {
    durable: true,
    arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': `${op.cola}.dlq` },
  });
  for (const routingKey of Object.keys(op.eventos)) await canal.bindQueue(op.cola, EXCHANGE_EVENTOS, routingKey);
}

/**
 * Qué hace con cada mensaje (igual que los consumidores de la Fase 4):
 *   - procesado bien (o repetido: el manejador es idempotente) → ack
 *   - JSON roto, `event_type` desconocido o fuera de contrato     → a la DLQ con su motivo (`aLaDlq`)
 *   - falla transitoria                                          → copia a `.reintento` con x-intentos + 1, y ack
 *   - falla en el último intento                                 → a la DLQ con REINTENTOS_AGOTADOS
 *
 * Si RabbitMQ está caído o se corta la conexión, reintenta conectarse cada `reconexionMs`.
 * Implementa los ganchos de Nest: alcanza con registrarlo como provider (useFactory).
 */
export class ConsumidorEventos implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger: Logger;
  private readonly op: Required<Omit<OpcionesConsumidor, 'colasViejas'>> & Pick<OpcionesConsumidor, 'colasViejas'>;

  private conexion?: ChannelModel;
  private canal?: ConfirmChannel;
  private consumerTag?: string;
  private timerReconexion?: NodeJS.Timeout;
  private detenido = false;
  private readonly enCurso = new Set<Promise<void>>();

  private avisarListo!: () => void;
  private readonly estaListo = new Promise<void>((resolve) => (this.avisarListo = resolve));

  constructor(opciones: OpcionesConsumidor) {
    this.op = { prefetch: 10, reintentoMs: 5_000, maxIntentos: 3, reconexionMs: 2_000, ...opciones };
    this.logger = new Logger(`Consumidor ${opciones.cola}`);
  }

  /** Se resuelve la primera vez que el consumidor queda escuchando la cola. */
  listo(): Promise<void> {
    return this.estaListo;
  }

  onApplicationBootstrap() {
    // No se espera: si RabbitMQ está caído, el servicio arranca igual y reintenta en segundo plano.
    void this.conectar();
  }

  // Deja de recibir, termina lo que está procesando y recién entonces cierra la conexión.
  // Lo que no llegó a confirmar vuelve a la cola: RabbitMQ lo reentrega (al menos una vez).
  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timerReconexion);
    if (this.canal && this.consumerTag) await this.canal.cancel(this.consumerTag).catch(() => undefined);
    await Promise.allSettled([...this.enCurso]);
    await this.conexion?.close().catch(() => undefined);
  }

  private async conectar() {
    if (this.detenido) return;
    let conexion: ChannelModel | undefined;
    try {
      conexion = await amqp.connect(this.op.rabbitmqUrl, { clientProperties: { connection_name: this.op.nombre } });
      conexion.on('error', (err) => this.logger.warn(`Conexión con RabbitMQ con error: ${err.message}`));
      conexion.on('close', () => {
        this.conexion = undefined;
        this.canal = undefined;
        if (!this.detenido) {
          this.logger.warn('Se cortó la conexión con RabbitMQ; reintentando');
          this.programarReconexion();
        }
      });

      const canal = await conexion.createConfirmChannel();
      canal.on('error', (err) => this.logger.warn(`Canal de RabbitMQ con error: ${err.message}`));
      // Si se cierra solo el canal, se cierra la conexión para que la reconexión arme todo de nuevo.
      canal.on('close', () => {
        if (!this.detenido) void conexion?.close().catch(() => undefined);
      });

      await declararTopologia(canal, this.op);
      await canal.prefetch(this.op.prefetch);
      if (this.detenido) {
        await conexion.close().catch(() => undefined);
        return;
      }
      this.conexion = conexion;
      this.canal = canal;

      const { consumerTag } = await canal.consume(this.op.cola, (msg) => {
        if (msg) this.seguir(this.manejar(canal, msg));
      });
      this.consumerTag = consumerTag;
      this.logger.log(`Escuchando ${Object.keys(this.op.eventos).join(', ')}`);
      this.avisarListo();
    } catch (err) {
      this.logger.warn(`No se pudo conectar a RabbitMQ (${(err as Error).message}); reintento en ${this.op.reconexionMs} ms`);
      await conexion?.close().catch(() => undefined);
      this.programarReconexion();
    }
  }

  private programarReconexion() {
    if (this.detenido || this.timerReconexion) return;
    this.timerReconexion = setTimeout(() => {
      this.timerReconexion = undefined;
      void this.conectar();
    }, this.op.reconexionMs);
  }

  private seguir(tarea: Promise<void>) {
    this.enCurso.add(tarea);
    void tarea
      .catch((err) => this.logger.error(`Error inesperado manejando un mensaje: ${(err as Error).message}`))
      .finally(() => this.enCurso.delete(tarea));
  }

  private async manejar(canal: ConfirmChannel, msg: ConsumeMessage): Promise<void> {
    const id = msg.properties.messageId ?? '(sin message_id)';

    let evento: { event_type?: unknown };
    try {
      evento = JSON.parse(msg.content.toString('utf8'));
    } catch (err) {
      this.logger.warn(`Mensaje ${id} con JSON inválido → DLQ`);
      await this.aLaDlq(canal, msg, 'JSON_INVALIDO', (err as Error).message);
      return;
    }

    // Todo lo que sigue corre dentro del span CONSUMER del mensaje (docs/adr/005-observabilidad.md).
    await consumirConTraza(this.op.cola, msg.properties.headers, evento, () => this.procesar(canal, msg, id, evento));
  }

  private async procesar(canal: ConfirmChannel, msg: ConsumeMessage, id: string, evento: { event_type?: unknown }): Promise<void> {
    // El tipo sale del sobre (no de la routing key: al volver de la sala de espera la routing key es la cola).
    const manejador = typeof evento?.event_type === 'string' ? this.op.eventos[evento.event_type] : undefined;
    if (!manejador) {
      this.logger.warn(`Mensaje ${id} con event_type desconocido (${String(evento?.event_type)}) → DLQ`);
      await this.aLaDlq(canal, msg, 'EVENTO_DESCONOCIDO', `La cola ${this.op.cola} no maneja el event_type ${String(evento?.event_type)}`);
      return;
    }
    const validacion = manejador.validar(evento);
    if (!validacion.ok) {
      const errores = JSON.stringify(validacion.errores);
      this.logger.warn(`Mensaje ${id} no cumple el contrato → DLQ: ${errores}`);
      await this.aLaDlq(canal, msg, 'FUERA_DE_CONTRATO', errores);
      return;
    }

    try {
      await manejador.manejar(evento);
      canal.ack(msg); // recién ahora: si nos caemos antes, RabbitMQ lo reentrega
    } catch (err) {
      marcarErrorActual(err);
      await this.reprogramarOFallar(canal, msg, id, err as Error);
    }
  }

  private async reprogramarOFallar(canal: ConfirmChannel, msg: ConsumeMessage, id: string, err: Error) {
    const intentos = Number(msg.properties.headers?.['x-intentos'] ?? 0) + 1;
    if (intentos >= this.op.maxIntentos) {
      this.logger.error(`Mensaje ${id} falló ${intentos} veces → DLQ: ${err.message}`);
      await this.aLaDlq(canal, msg, 'REINTENTOS_AGOTADOS', err.message, intentos);
      return;
    }

    this.logger.warn(`Mensaje ${id} falló (intento ${intentos}/${this.op.maxIntentos}); reintento en ${this.op.reintentoMs} ms: ${err.message}`);
    const headers = { ...msg.properties.headers };
    for (const h of HEADERS_DEL_BROKER) delete headers[h];

    // Primero se guarda la copia en la sala de espera (con confirmación) y recién después se confirma
    // el original: si algo falla en el medio, como mucho queda un duplicado, nunca una pérdida.
    canal.publish('', `${this.op.cola}.reintento`, msg.content, {
      persistent: true,
      mandatory: true,
      contentType: msg.properties.contentType,
      messageId: msg.properties.messageId,
      type: msg.properties.type,
      headers: { ...headers, 'x-intentos': intentos },
    });
    await canal.waitForConfirms();
    canal.ack(msg);
  }

  /**
   * Manda el mensaje a la DLQ con la nota del motivo (Fase 16): publica una copia en `<cola>.dlq` con confirmación
   * y recién después confirma el original. Si la copia no se puede publicar, queda el camino de siempre: `nack`
   * sin requeue, y RabbitMQ la manda a la DLQ por `x-dead-letter-routing-key` (sin motivo).
   */
  private async aLaDlq(canal: ConfirmChannel, msg: ConsumeMessage, motivo: MotivoFalla, error: string, intentos = Number(msg.properties.headers?.['x-intentos'] ?? 0) + 1) {
    try {
      canal.publish('', `${this.op.cola}.dlq`, msg.content, {
        persistent: true,
        mandatory: true,
        contentType: msg.properties.contentType,
        messageId: msg.properties.messageId,
        type: msg.properties.type,
        headers: headersDeFalla(msg.properties.headers, { motivo, error, cola: this.op.cola, intentos }),
      });
      await canal.waitForConfirms();
      canal.ack(msg);
    } catch (err) {
      this.logger.warn(`No se pudo copiar el mensaje a la DLQ con su motivo (${(err as Error).message}); va por nack`);
      try {
        canal.nack(msg, false, false);
      } catch {
        // El canal se cerró: RabbitMQ reentrega el mensaje al reconectar.
      }
    }
  }
}
