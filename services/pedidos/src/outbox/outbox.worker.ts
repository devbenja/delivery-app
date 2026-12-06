import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { RabbitPublisher } from './rabbitmq.publisher';

const TAMANO_LOTE = 50;

interface FilaOutbox {
  id: string;
  event_type: string;
  payload: unknown;
  traceparent: string | null;
}

/**
 * El "ayudante del mozo": cada `outboxPollMs` toma los eventos pendientes de la outbox,
 * los publica en RabbitMQ y los marca como publicados.
 *
 * Garantía: al menos una vez. Si se cae después de publicar y antes de marcar,
 * la transacción se revierte y el evento se vuelve a publicar en el siguiente ciclo.
 */
@Injectable()
export class OutboxWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorker.name);
  private timer?: NodeJS.Timeout;
  private cicloEnCurso?: Promise<void>;
  private detenido = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly publisher: RabbitPublisher,
  ) {}

  onApplicationBootstrap() {
    if (this.config.outboxWorkerEnabled) this.programarSiguienteCiclo();
  }

  // Se detiene antes de que Prisma y RabbitMQ se desconecten (eso ocurre en onApplicationShutdown).
  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timer);
    await this.cicloEnCurso;
  }

  private programarSiguienteCiclo() {
    if (this.detenido) return;
    this.timer = setTimeout(() => {
      this.cicloEnCurso = this.ciclo().finally(() => {
        this.cicloEnCurso = undefined;
        this.programarSiguienteCiclo();
      });
    }, this.config.outboxPollMs);
  }

  private async ciclo() {
    try {
      // Si el lote vino lleno, probablemente quedan más: se sigue sin esperar.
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
          // FOR UPDATE SKIP LOCKED: si hay varias instancias del servicio, cada una toma filas distintas.
          const filas = await tx.$queryRaw<FilaOutbox[]>`
            SELECT id, event_type, payload, traceparent
            FROM outbox_events
            WHERE published_at IS NULL
            ORDER BY seq
            LIMIT ${TAMANO_LOTE}
            FOR UPDATE SKIP LOCKED`;
          if (filas.length === 0) return 0;

          for (const fila of filas) {
            intentados.push(fila.id);
            await this.publisher.publicar(fila.event_type, fila.payload, fila.id, fila.traceparent);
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
      // La transacción se revirtió: los eventos siguen pendientes. Se deja registro del intento fallido.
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
