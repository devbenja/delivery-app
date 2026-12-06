// La outbox (Fase 1) para cualquier servicio que publique eventos: el cambio de estado y su evento
// se guardan en la MISMA transacción, y un trabajador los publica después en RabbitMQ.
//
// Cada servicio necesita en su schema de Prisma el modelo `OutboxEvent` (tabla `outbox_events`),
// igual al de services/pedidos/prisma/schema.prisma.
import { randomBytes, randomUUID } from 'node:crypto';
import { Logger, OnApplicationBootstrap, OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel } from 'amqplib';
import { EXCHANGE_EVENTOS } from './consumidor';
import { publicarConTraza } from '../observabilidad/amqp';
import { traceparentActual, trazaActual } from '../observabilidad/telemetria';

/** El sobre estándar de todo evento (contracts/events/README.md). */
export interface Sobre<T> {
  event_id: string;
  trace_id: string;
  timestamp: string;
  event_type: string;
  payload: T;
}

const TRACE_ID = /^[0-9a-f]{32}$/;

/** Arma el sobre y la fila de la outbox. Se pasa a `tx.outboxEvent.create({ data })` dentro de la transacción. */
export function filaOutbox<T>(opciones: {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: T;
  /**
   * El trace_id del evento o la solicitud que causó este, por si no hay un span activo. Si lo hay
   * (solicitud HTTP o mensaje que se está procesando), manda el span: docs/adr/005-observabilidad.md.
   */
  traceId?: string;
  ocurrioEn?: Date;
}) {
  const id = randomUUID();
  const ocurrioEn = opciones.ocurrioEn ?? new Date();
  const activa = trazaActual();
  const traceId = activa?.trace_id ?? (opciones.traceId && TRACE_ID.test(opciones.traceId) ? opciones.traceId : randomBytes(16).toString('hex'));
  const sobre: Sobre<T> = {
    event_id: id,
    trace_id: traceId,
    timestamp: ocurrioEn.toISOString(),
    event_type: opciones.eventType,
    payload: opciones.payload,
  };
  return {
    id,
    aggregateType: opciones.aggregateType,
    aggregateId: opciones.aggregateId,
    eventType: opciones.eventType,
    occurredAt: ocurrioEn,
    payload: sobre as unknown as object,
    /** De qué span cuelga la publicación (la outbox la hace después, desde otro contexto). */
    traceparent: activa ? (traceparentActual() ?? null) : null,
  };
}

/**
 * Publica en `delivery.events` con *publisher confirms*: `publicar` termina recién cuando RabbitMQ
 * confirmó que guardó el mensaje. Conexión perezosa: si RabbitMQ está caído, se reintenta en el próximo ciclo.
 */
export class PublicadorEventos implements OnApplicationShutdown {
  private readonly logger = new Logger(PublicadorEventos.name);
  private conexion?: ChannelModel;
  private canal?: ConfirmChannel;
  private conectando?: Promise<ConfirmChannel>;

  constructor(
    private readonly rabbitmqUrl: string,
    private readonly nombre: string,
  ) {}

  /** `traceparent`: el guardado en la outbox junto al evento; el mensaje sale con el del span que publica. */
  async publicar(routingKey: string, contenido: unknown, messageId: string, traceparent?: string | null): Promise<void> {
    const canal = await this.obtenerCanal();
    await publicarConTraza(routingKey, contenido as { trace_id?: unknown }, traceparent, async (headers) => {
      canal.publish(EXCHANGE_EVENTOS, routingKey, Buffer.from(JSON.stringify(contenido)), {
        persistent: true,
        contentType: 'application/json',
        messageId,
        type: routingKey,
        headers,
      });
      await canal.waitForConfirms();
    });
  }

  private obtenerCanal(): Promise<ConfirmChannel> {
    if (this.canal) return Promise.resolve(this.canal);
    this.conectando ??= this.conectar().finally(() => {
      this.conectando = undefined;
    });
    return this.conectando;
  }

  private async conectar(): Promise<ConfirmChannel> {
    const conexion = await amqp.connect(this.rabbitmqUrl, { clientProperties: { connection_name: `${this.nombre}-outbox` } });
    conexion.on('error', (err) => this.logger.warn(`Conexión con RabbitMQ con error: ${err.message}`));
    conexion.on('close', () => {
      this.conexion = undefined;
      this.canal = undefined;
    });
    const canal = await conexion.createConfirmChannel();
    canal.on('error', (err) => this.logger.warn(`Canal de RabbitMQ con error: ${err.message}`));
    canal.on('close', () => {
      this.canal = undefined;
    });
    await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
    this.conexion = conexion;
    this.canal = canal;
    return canal;
  }

  async onApplicationShutdown() {
    await this.conexion?.close().catch(() => undefined);
  }
}

/** Lo mínimo de un cliente de Prisma que usa el trabajador (cualquier PrismaClient lo cumple). */
export interface PrismaParaOutbox {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $transaction<R>(fn: (tx: any) => Promise<R>, opciones?: { timeout?: number }): Promise<R>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $executeRaw(consulta: TemplateStringsArray, ...valores: any[]): Promise<number>;
}

interface FilaOutbox {
  id: string;
  event_type: string;
  payload: unknown;
  traceparent: string | null;
}

const TAMANO_LOTE = 50;

/**
 * El "ayudante del mozo": cada `pollMs` toma los eventos pendientes de la outbox, los publica y los
 * marca como publicados. Garantía: al menos una vez (si se cae entre publicar y marcar, se republica).
 */
export class TrabajadorOutbox implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TrabajadorOutbox.name);
  private timer?: NodeJS.Timeout;
  private cicloEnCurso?: Promise<void>;
  private detenido = false;
  /** Si alguien pide un ciclo mientras otro corre, se hace otro al terminar (no se pierde el aviso). */
  private pendiente = false;

  constructor(
    private readonly prisma: PrismaParaOutbox,
    private readonly publicador: PublicadorEventos,
    private readonly pollMs: number,
    private readonly habilitado = true,
  ) {}

  onApplicationBootstrap() {
    if (this.habilitado) this.programar(this.pollMs);
  }

  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timer);
    await this.cicloEnCurso;
  }

  /** Publica ya, sin esperar al próximo ciclo (p. ej. justo después de guardar un evento). */
  avisar() {
    if (!this.habilitado || this.detenido) return;
    if (this.cicloEnCurso) {
      this.pendiente = true;
      return;
    }
    clearTimeout(this.timer);
    this.programar(0);
  }

  private programar(ms: number) {
    if (this.detenido) return;
    this.timer = setTimeout(() => {
      this.cicloEnCurso = this.ciclo().finally(() => {
        this.cicloEnCurso = undefined;
        const otraVez = this.pendiente;
        this.pendiente = false;
        this.programar(otraVez ? 0 : this.pollMs);
      });
    }, ms);
  }

  private async ciclo() {
    try {
      while (!this.detenido && (await this.procesarLote()) === TAMANO_LOTE);
    } catch (err) {
      this.logger.warn(`No se pudo publicar la outbox, se reintenta en el próximo ciclo: ${(err as Error).message}`);
    }
  }

  /** Publica un lote de eventos pendientes. Devuelve cuántos publicó. */
  async procesarLote(): Promise<number> {
    const intentados: string[] = [];
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // FOR UPDATE SKIP LOCKED: con varias instancias del servicio, cada una toma filas distintas.
          const filas: FilaOutbox[] = await tx.$queryRaw`
            SELECT id, event_type, payload, traceparent
            FROM outbox_events
            WHERE published_at IS NULL
            ORDER BY seq
            LIMIT ${TAMANO_LOTE}
            FOR UPDATE SKIP LOCKED`;
          if (filas.length === 0) return 0;
          for (const fila of filas) {
            intentados.push(fila.id);
            await this.publicador.publicar(fila.event_type, fila.payload, fila.id, fila.traceparent);
          }
          await tx.$executeRaw`
            UPDATE outbox_events
            SET published_at = now(), attempts = attempts + 1, last_error = NULL
            WHERE id = ANY(${intentados}::uuid[])`;
          return filas.length;
        },
        { timeout: 30_000 },
      );
    } catch (err) {
      if (intentados.length > 0) {
        await this.prisma.$executeRaw`
          UPDATE outbox_events
          SET attempts = attempts + 1, last_error = ${(err as Error).message}
          WHERE id = ANY(${intentados}::uuid[]) AND published_at IS NULL`.catch(() => undefined);
      }
      throw err;
    }
  }
}
