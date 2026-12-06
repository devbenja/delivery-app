import { DynamicModule, Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { IdempotenciaService } from './pagos/idempotencia.service';
import { PagosController } from './pagos/pagos.controller';
import { PagosService } from './pagos/pagos.service';
import { PASARELA, PasarelaSimulada } from './pasarela/pasarela';
import { PedidosClient } from './pedidos/pedidos.client';
import { PrismaService } from './prisma/prisma.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [PagosController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        IdempotenciaService,
        PedidosClient,
        PagosService,
        // Para cambiar a una pasarela real alcanza con otra clase que cumpla la interfaz `Pasarela`.
        { provide: PASARELA, useFactory: () => new PasarelaSimulada(config.pasarelaLatenciaMs) },
        JwtAuthGuard,
        // Solo la clave pública: pagos puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
