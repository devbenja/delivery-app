import { DynamicModule, Module } from '@nestjs/common';
import { chequeoRedis, proveedoresSalud, SaludController } from '@delivery/shared';
import { VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { GatewayController } from './gateway.controller';
import { LimitadorIntentos } from './limitador-intentos';
import { ProxyService } from './proxy.service';
import { SeguimientoWs } from './seguimiento.ws';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, GatewayController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'gateway', chequeos: () => [chequeoRedis(config.redisUrl)] }),
        // El gateway solo tiene la clave pública: puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
        ProxyService,
        LimitadorIntentos,
        SeguimientoWs,
      ],
    };
  }
}
