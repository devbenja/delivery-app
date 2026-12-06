import { DynamicModule, Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { DespachoController } from './despacho/despacho.controller';
import { DespachoService } from './despacho/despacho.service';
import { ConsumidorPedidoConfirmado } from './despacho/pedido-confirmado.consumer';
import { RuteoService } from './despacho/ruteo.service';
import { RedisService } from './redis/redis.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [DespachoController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        RedisService,
        RuteoService,
        DespachoService,
        ConsumidorPedidoConfirmado,
        JwtAuthGuard,
        // Solo la clave pública: despacho puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
