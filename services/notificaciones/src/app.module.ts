import { DynamicModule, Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { ConsumidorPedidoConfirmado } from './consumidor/pedido-confirmado.consumer';
import { BandejaService } from './notificaciones/bandeja.service';
import { NotificacionesController } from './notificaciones/notificaciones.controller';
import { NotificacionesService } from './notificaciones/notificaciones.service';
import { PrismaService } from './prisma/prisma.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [NotificacionesController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        NotificacionesService,
        ConsumidorPedidoConfirmado,
        BandejaService,
        JwtAuthGuard,
        // Solo la clave pública: notificaciones puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
