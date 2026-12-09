import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { consumirConTraza, contratoEventos, headersDeFalla, marcarErrorActual, type MotivoFalla } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { ESQUEMAS, type EventoDelPedido } from '../notificaciones/eventos';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { COLA, COLA_DLQ, COLA_REINTENTO, declararTopologia } from '../topologia';

/** Headers que agrega RabbitMQ al mover un mensaje entre colas; no se copian al reprogramarlo. */
const HEADERS_DEL_BROKER = ['x-death', 'x-first-death-exchange', 'x-first-death-queue', 'x-first-death-reason'];

/**
 * El "cartero que reparte": escucha la cola notificaciones.pedidos (los seis eventos del pedido) y decide qué
 * hacer con cada carta (contracts/events/notificaciones.asyncapi.yaml v0.5.0):
 *   - procesada bien o repetida      → ack
 *   - ilegible o fuera de contrato    → a la DLQ con su motivo (reintentar no la arregla)
 *   - falla transitoria               → copia a la sala de espera con x-intentos + 1, y ack
 *     (también un evento de un pedido que todavía no se conoce: su confirmación puede venir atrás)
 *   - falla en el último intento      → a la DLQ con REINTENTOS_AGOTADOS
 *
 * "A la DLQ con su motivo" (Fase 16, contracts/events/operaciones.asyncapi.yaml): una copia con headers que dicen
 * por qué falló, y recién después ack. Si la copia no se puede publicar, nack sin requeue (llega sin motivo).
 *
 * Si RabbitMQ está caído o se corta la conexión, reintenta conectarse cada `reconexionMs`.
 */
@Injectable()
export class ConsumidorPedidos implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConsumidorPedidos.name);

  private conexion?: ChannelModel;
  private canal?: ConfirmChannel;
  private consumerTag?: string;
  private timerReconexion?: NodeJS.Timeout;
  private detenido = false;
  private readonly enCurso = new Set<Promise<void>>();

  private avisarListo!: () => void;
  private readonly estaListo = new Promise<void>((resolve) => (this.avisarListo = resolve));

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly notificaciones: NotificacionesService,
  ) {}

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
      // connection_name: así se la reconoce en el panel de RabbitMQ (pestaña Connections).
      conexion = await amqp.connect(this.config.rabbitmqUrl, { clientProperties: { connection_name: 'notificaciones' } });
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

      await declararTopologia(canal, this.config);
      await canal.prefetch(this.config.prefetch);
      if (this.detenido) {
        await conexion.close().catch(() => undefined);
        return;
      }
      this.conexion = conexion;
      this.canal = canal;

      const { consumerTag } = await canal.consume(COLA, (msg) => {
        if (msg) this.seguir(this.manejar(canal, msg));
      });
      this.consumerTag = consumerTag;
      this.logger.log(`Escuchando la cola ${COLA}`);
      this.avisarListo();
    } catch (err) {
      this.logger.warn(`No se pudo conectar a RabbitMQ (${(err as Error).message}); reintento en ${this.config.reconexionMs} ms`);
      await conexion?.close().catch(() => undefined);
      this.programarReconexion();
    }
  }

  private programarReconexion() {
    if (this.detenido || this.timerReconexion) return;
    this.timerReconexion = setTimeout(() => {
      this.timerReconexion = undefined;
      void this.conectar();
    }, this.config.reconexionMs);
  }

  private seguir(tarea: Promise<void>) {
    this.enCurso.add(tarea);
    void tarea
      .catch((err) => this.logger.error(`Error inesperado manejando un mensaje: ${(err as Error).message}`))
      .finally(() => this.enCurso.delete(tarea));
  }

  private async manejar(canal: ConfirmChannel, msg: ConsumeMessage): Promise<void> {
    const id = msg.properties.messageId ?? '(sin message_id)';

    let evento: unknown;
    try {
      evento = JSON.parse(msg.content.toString('utf8'));
    } catch (err) {
      this.logger.warn(`Mensaje ${id} con JSON inválido → DLQ`);
      await this.aLaDlq(canal, msg, 'JSON_INVALIDO', (err as Error).message);
      return;
    }

    // Todo lo que sigue corre dentro del span CONSUMER del mensaje: los logs llevan su trace_id
    // (docs/adr/005-observabilidad.md).
    await consumirConTraza(COLA, msg.properties.headers, evento, () => this.procesar(canal, msg, id, evento));
  }

  private async procesar(canal: ConfirmChannel, msg: ConsumeMessage, id: string, evento: unknown): Promise<void> {
    const tipo = (evento as { event_type?: unknown } | null)?.event_type;
    const esquema = typeof tipo === 'string' ? ESQUEMAS[tipo as EventoDelPedido['event_type']] : undefined;
    const validacion = esquema
      ? contratoEventos(esquema.contrato).validar(esquema.esquema, evento)
      : { ok: false as const, errores: [{ campo: 'event_type', mensaje: `no es un evento que escuche este servicio: ${String(tipo)}` }] };
    if (!validacion.ok) {
      const errores = JSON.stringify(validacion.errores);
      this.logger.warn(`Mensaje ${id} no cumple el contrato → DLQ: ${errores}`);
      await this.aLaDlq(canal, msg, 'FUERA_DE_CONTRATO', errores);
      return;
    }

    try {
      await this.notificaciones.procesar(evento as EventoDelPedido);
      canal.ack(msg); // recién ahora: si nos caemos antes, RabbitMQ lo reentrega
    } catch (err) {
      marcarErrorActual(err);
      await this.reprogramarOFallar(canal, msg, id, err as Error);
    }
  }

  private async reprogramarOFallar(canal: ConfirmChannel, msg: ConsumeMessage, id: string, err: Error) {
    const intentos = Number(msg.properties.headers?.['x-intentos'] ?? 0) + 1;
    if (intentos >= this.config.maxIntentos) {
      this.logger.error(`Mensaje ${id} falló ${intentos} veces → DLQ: ${err.message}`);
      await this.aLaDlq(canal, msg, 'REINTENTOS_AGOTADOS', err.message, intentos);
      return;
    }

    this.logger.warn(`Mensaje ${id} falló (intento ${intentos}/${this.config.maxIntentos}); reintento en ${this.config.reintentoMs} ms: ${err.message}`);
    const headers = { ...msg.properties.headers };
    for (const h of HEADERS_DEL_BROKER) delete headers[h];

    // Primero se guarda la copia en la sala de espera (con confirmación) y recién después se confirma
    // el original: si algo falla en el medio, como mucho queda un duplicado, nunca una pérdida.
    canal.publish('', COLA_REINTENTO, msg.content, {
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

  /** Copia a la DLQ con la nota del motivo, confirmada, y después ack. Si no se puede, nack (sin motivo). */
  private async aLaDlq(canal: ConfirmChannel, msg: ConsumeMessage, motivo: MotivoFalla, error: string, intentos = Number(msg.properties.headers?.['x-intentos'] ?? 0) + 1) {
    try {
      canal.publish('', COLA_DLQ, msg.content, {
        persistent: true,
        mandatory: true,
        contentType: msg.properties.contentType,
        messageId: msg.properties.messageId,
        type: msg.properties.type,
        headers: headersDeFalla(msg.properties.headers, { motivo, error, cola: COLA, intentos }),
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
