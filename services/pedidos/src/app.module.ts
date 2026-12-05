import { DynamicModule, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from './config';
import { OutboxModule } from './outbox/outbox.module';
import { PedidosModule } from './pedidos/pedidos.module';
import { PrismaService } from './prisma/prisma.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [PedidosModule, OutboxModule],
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService],
      exports: [APP_CONFIG, PrismaService],
    };
  }
}
