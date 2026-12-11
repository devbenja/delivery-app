import { DynamicModule, Module } from '@nestjs/common';
import { chequeoPostgres, chequeoRabbit, proveedoresSalud, SaludController } from '@delivery/shared';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { AuditoriaController } from './auditoria/auditoria.controller';
import { APP_CONFIG, AppConfig } from './config';
import { MensajesController } from './mensajes/mensajes.controller';
import { MensajesService } from './mensajes/mensajes.service';
import { PublicadorReprocesos } from './mensajes/publicador-reprocesos';
import { PrismaService } from './prisma/prisma.service';
import { RecolectorDlq } from './recolector/recolector-dlq';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, MensajesController, AuditoriaController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'operaciones', inject: [PrismaService], chequeos: (prisma: PrismaService) => [chequeoPostgres(prisma), chequeoRabbit(config.rabbitmqUrl)] }),
        PrismaService,
        RecolectorDlq,
        PublicadorReprocesos,
        MensajesService,
        JwtAuthGuard,
        // Solo la clave pública: operaciones puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
