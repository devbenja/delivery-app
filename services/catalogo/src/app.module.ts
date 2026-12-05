import { DynamicModule, Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { MenuCache } from './cache/menu-cache';
import { APP_CONFIG, AppConfig } from './config';
import { PrismaService } from './prisma/prisma.service';
import { ProductosController } from './productos/productos.controller';
import { ProductosService } from './productos/productos.service';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [ProductosController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        MenuCache,
        ProductosService,
        JwtAuthGuard,
        // Solo la clave pública: catálogo puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
      ],
    };
  }
}
