import { DynamicModule, Module } from '@nestjs/common';
import { chequeoPostgres, chequeoRabbit, proveedoresSalud, SaludController } from '@delivery/shared';
import { VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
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
      controllers: [SaludController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'pedidos', inject: [PrismaService], chequeos: (prisma: PrismaService) => [chequeoPostgres(prisma), chequeoRabbit(config.rabbitmqUrl)] }),
        PrismaService,
        // Solo la clave pública: pedidos puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
      exports: [APP_CONFIG, PrismaService, VERIFICADOR_JWT],
    };
  }
}
