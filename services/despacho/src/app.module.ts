import { DynamicModule, Module } from '@nestjs/common';
import { chequeoRabbit, chequeoRedis, proveedoresSalud, SaludController } from '@delivery/shared';
import { ConsumidorEventos, JwtAuthGuard, PublicadorEventos, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { consumidorPedidos } from './despacho/consumidor';
import { CotizacionService } from './despacho/cotizacion';
import { DespachoController } from './despacho/despacho.controller';
import { DespachoService } from './despacho/despacho.service';
import { OutboxRedis } from './despacho/outbox-redis';
import { RuteoService } from './despacho/ruteo.service';
import { RedisService } from './redis/redis.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, DespachoController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'despacho', chequeos: () => [chequeoRedis(config.redisUrl), chequeoRabbit(config.rabbitmqUrl)] }),
        RedisService,
        RuteoService,
        DespachoService,
        CotizacionService,
        consumidorPedidos,
        { provide: PublicadorEventos, useFactory: () => new PublicadorEventos(config.rabbitmqUrl, 'despacho') },
        OutboxRedis,
        JwtAuthGuard,
        // Solo la clave pública: despacho puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
