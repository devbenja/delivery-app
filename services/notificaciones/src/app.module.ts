import { DynamicModule, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from './config';
import { ConsumidorPedidoCreado } from './consumidor/pedido-creado.consumer';
import { NotificacionesService } from './notificaciones/notificaciones.service';
import { PrismaService } from './prisma/prisma.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService, NotificacionesService, ConsumidorPedidoCreado],
    };
  }
}
