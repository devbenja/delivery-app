import { DynamicModule, Module } from '@nestjs/common';
import { chequeoPostgres, proveedoresSalud, SaludController } from '@delivery/shared';
import { AuthModule } from './auth/auth.module';
import { APP_CONFIG, AppConfig } from './config';
import { PrismaService } from './prisma/prisma.service';
import { UsuariosModule } from './usuarios/usuarios.module';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [AuthModule, UsuariosModule],
      controllers: [SaludController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'usuarios', inject: [PrismaService], chequeos: (prisma: PrismaService) => [chequeoPostgres(prisma)] }),
      ],
      exports: [APP_CONFIG, PrismaService],
    };
  }
}
