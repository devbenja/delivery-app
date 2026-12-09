import { DynamicModule, Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { ConsumidorPedidos } from './consumidor/pedidos.consumer';
import { BandejaService } from './notificaciones/bandeja.service';
import { NotificacionesController } from './notificaciones/notificaciones.controller';
import { NotificacionesService } from './notificaciones/notificaciones.service';
import { PrismaService } from './prisma/prisma.service';
import { EnviadorPush } from './push/enviador';
import { PushController } from './push/push.controller';
import { PushService } from './push/push.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [NotificacionesController, PushController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        NotificacionesService,
        ConsumidorPedidos,
        PushService,
        EnviadorPush,
        BandejaService,
        JwtAuthGuard,
        // Solo la clave pública: notificaciones puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
