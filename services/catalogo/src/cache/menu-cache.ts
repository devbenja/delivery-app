import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config';
import { MenuDto } from '../productos/productos.types';

export type LecturaCache = { estado: 'HIT'; menu: MenuDto } | { estado: 'MISS' } | { estado: 'BYPASS' };

const clave = (comercioId: string) => `catalogo:menu:${comercioId}`;

/**
 * La "pizarra" del mozo: una copia del menú de cada comercio en Redis.
 * Nunca hace fallar una solicitud: si Redis no responde, avisa BYPASS y el servicio sigue con Postgres.
 */
@Injectable()
export class MenuCache implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(MenuCache.name);
  private readonly redis: Redis;
  private disponible = false;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      // Sin cola de espera: si Redis no está conectado, el comando falla al instante (→ BYPASS)
      // en vez de quedar esperando y demorar la respuesta.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: 1_000,
      commandTimeout: 500,
      // Mientras esté caído, reintenta conectarse cada vez más espaciado (máximo cada 5 s).
      retryStrategy: (intentos) => Math.min(intentos * 250, 5_000),
    });
    // Se avisa solo cuando cambia el estado, para no llenar el log con un error por reintento.
    this.redis.on('ready', () => {
      if (!this.disponible) this.logger.log('Redis disponible: el menú se sirve con caché');
      this.disponible = true;
    });
    this.redis.on('error', (err) => {
      if (this.disponible) this.logger.warn(`Redis no disponible, el menú se sirve desde Postgres: ${err.message}`);
      this.disponible = false;
    });
  }

  async onModuleInit() {
    // Se espera la primera conexión para que la primera lectura ya pueda usar la caché.
    // Si Redis está caído, el servicio arranca igual y sigue reintentando en segundo plano.
    await this.redis.connect().catch((err: Error) => this.logger.warn(`Redis no disponible al arrancar: ${err.message}`));
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }

  async leer(comercioId: string): Promise<LecturaCache> {
    try {
      const guardado = await this.redis.get(clave(comercioId));
      if (guardado === null) return { estado: 'MISS' };
      return { estado: 'HIT', menu: JSON.parse(guardado) as MenuDto };
    } catch (err) {
      // JSON corrupto en Redis: se trata como si no estuviera (se vuelve a escribir bien).
      if (err instanceof SyntaxError) return { estado: 'MISS' };
      return { estado: 'BYPASS' };
    }
  }

  async guardar(comercioId: string, menu: MenuDto): Promise<void> {
    await this.redis.set(clave(comercioId), JSON.stringify(menu), 'EX', this.config.menuTtlSegundos).catch(() => undefined);
  }

  /** Borra la copia del menú. Si Redis no responde, la copia vieja vence sola por el TTL. */
  async invalidar(comercioId: string): Promise<void> {
    await this.redis.del(clave(comercioId)).catch((err: Error) => {
      this.logger.warn(`No se pudo invalidar el menú de ${comercioId} (vencerá en ${this.config.menuTtlSegundos} s): ${err.message}`);
    });
  }
}
