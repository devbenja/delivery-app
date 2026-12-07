import { DynamicModule, Module } from '@nestjs/common';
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
      controllers: [MensajesController, AuditoriaController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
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
