// El "empleado de la oficina de cartas sin destino" (Fase 16, contracts/events/operaciones.asyncapi.yaml):
// vacía cada DLQ en la tabla mensajes_fallidos. Primero archiva, después hace ack: si se cae en el medio,
// RabbitMQ reentrega la carta y la clave de deduplicación evita guardarla dos veces.
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import amqp, { Channel, ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { APP_CONFIG, AppConfig } from '../config';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { filaDe } from './archivar';

@Injectable()
export class RecolectorDlq implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RecolectorDlq.name);
  private conexion?: ChannelModel;
  private canal?: Channel;
  /** Canal con confirmaciones para reprocesar (lo usa PublicadorReprocesos). */
  canalPublicacion?: ConfirmChannel;
  private timerReconexion?: NodeJS.Timeout;
  private detenido = false;
  private readonly enCurso = new Set<Promise<void>>();
  private avisarListo!: () => void;
  private readonly yaListo = new Promise<void>((r) => (this.avisarListo = r));

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Se resuelve cuando ya escucha todas las DLQ (lo usan los tests). */
  listo(): Promise<void> {
    return this.yaListo;
  }

  onApplicationBootstrap() {
    void this.conectar();
  }

  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timerReconexion);
    await Promise.allSettled([...this.enCurso]);
    await this.conexion?.close().catch(() => undefined);
  }

  private async conectar() {
    if (this.detenido) return;
    let conexion: ChannelModel | undefined;
    try {
      conexion = await amqp.connect(this.config.rabbitmqUrl, { clientProperties: { connection_name: 'operaciones' } });
      conexion.on('error', (err) => this.logger.warn(`Error en la conexión con RabbitMQ: ${err.message}`));
      conexion.on('close', () => {
        this.canal = undefined;
        this.canalPublicacion = undefined;
        if (!this.detenido) {
          this.logger.warn('Se cerró la conexión con RabbitMQ; reconectando');
          this.programarReconexion();
        }
      });
      const canal = await conexion.createChannel();
      const canalPublicacion = await conexion.createConfirmChannel();
      await canal.prefetch(this.config.prefetch);
      // Cada dueño declara su DLQ al arrancar; acá solo se confirma que exista, igual que la declara él.
      for (const dlq of this.config.colasDlq) await canal.assertQueue(dlq, { durable: true });
      if (this.detenido) {
        await conexion.close().catch(() => undefined);
        return;
      }
      this.conexion = conexion;
      this.canal = canal;
      this.canalPublicacion = canalPublicacion;
      for (const dlq of this.config.colasDlq) {
        await canal.consume(dlq, (msg) => {
          if (msg) this.seguir(this.archivar(canal, dlq, msg));
        });
      }
      this.logger.log(`Escuchando ${this.config.colasDlq.length} DLQ: ${this.config.colasDlq.join(', ')}`);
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
      .catch((err) => this.logger.error(`Error inesperado archivando un mensaje: ${(err as Error).message}`))
      .finally(() => this.enCurso.delete(tarea));
  }

  private async archivar(canal: Channel, dlq: string, msg: ConsumeMessage): Promise<void> {
    const fila = filaDe(dlq, msg);
    try {
      await this.prisma.mensajeFallido.create({ data: fila });
      this.logger.warn(`Mensaje fallido de ${fila.colaOrigen} archivado (${fila.motivo}, ${fila.eventType ?? 'sin event_type'})`);
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
        // La base no está: la carta vuelve al buzón y se reintenta después (sin girar a toda velocidad).
        this.logger.error(`No se pudo archivar un mensaje de ${dlq}: ${(err as Error).message}; vuelve a la cola`);
        await new Promise((r) => setTimeout(r, this.config.reconexionMs));
        try {
          canal.nack(msg, false, true);
        } catch {
          // El canal se cerró: RabbitMQ lo reentrega solo.
        }
        return;
      }
      // P2002 = ya estaba archivado (reentrega): se confirma igual.
    }
    try {
      canal.ack(msg);
    } catch {
      // El canal se cerró: RabbitMQ lo reentrega y la deduplicación lo ignora.
    }
  }
}
