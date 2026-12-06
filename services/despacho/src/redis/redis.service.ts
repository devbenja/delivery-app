import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config';

/**
 * El cliente de Redis del servicio. En despacho Redis no es una caché: ES el dato
 * (posiciones, asignaciones). Por eso, si no responde, las operaciones fallan (503/reintento)
 * en vez de seguir como si nada. La persistencia la da `appendonly yes` en docker-compose.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  readonly cliente: Redis;
  private disponible = false;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.cliente = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 2,
      connectTimeout: 2_000,
      retryStrategy: (intentos) => Math.min(intentos * 250, 5_000),
    });
    this.cliente.on('ready', () => {
      if (!this.disponible) this.logger.log('Conectado a Redis');
      this.disponible = true;
    });
    this.cliente.on('error', (err) => {
      if (this.disponible) this.logger.warn(`Redis no disponible: ${err.message}`);
      this.disponible = false;
    });
  }

  async onApplicationShutdown() {
    await this.cliente.quit().catch(() => this.cliente.disconnect());
  }
}
