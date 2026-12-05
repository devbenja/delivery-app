import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel } from 'amqplib';
import { APP_CONFIG, AppConfig } from '../config';

export const EXCHANGE_EVENTOS = 'delivery.events';

/**
 * Publica en el exchange `delivery.events` con *publisher confirms*: `publicar` solo termina
 * cuando RabbitMQ confirmó que guardó el mensaje. La conexión es perezosa: si RabbitMQ está caído,
 * el servicio arranca igual y se reintenta en el siguiente ciclo del worker.
 */
@Injectable()
export class RabbitPublisher implements OnApplicationShutdown {
  private readonly logger = new Logger(RabbitPublisher.name);
  private conexion?: ChannelModel;
  private canal?: ConfirmChannel;
  private conectando?: Promise<ConfirmChannel>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async publicar(routingKey: string, contenido: unknown, messageId: string): Promise<void> {
    const canal = await this.obtenerCanal();
    canal.publish(EXCHANGE_EVENTOS, routingKey, Buffer.from(JSON.stringify(contenido)), {
      persistent: true, // deliveryMode 2: sobrevive a un reinicio de RabbitMQ
      contentType: 'application/json',
      messageId,
      type: routingKey,
    });
    await canal.waitForConfirms();
  }

  private obtenerCanal(): Promise<ConfirmChannel> {
    if (this.canal) return Promise.resolve(this.canal);
    this.conectando ??= this.conectar().finally(() => {
      this.conectando = undefined;
    });
    return this.conectando;
  }

  private async conectar(): Promise<ConfirmChannel> {
    const conexion = await amqp.connect(this.config.rabbitmqUrl);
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
