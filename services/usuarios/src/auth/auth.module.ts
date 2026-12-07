import { Module } from '@nestjs/common';
import { JwtAuthGuard, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordHasher } from './password-hasher';
import { SesionesService } from './sesiones.service';
import { TokenService } from './token.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordHasher,
    TokenService,
    SesionesService,
    // El verificador deriva la clave pública de la privada de este servicio.
    { provide: VERIFICADOR_JWT, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new VerificadorJwt(c.jwtPrivateKeyPem) },
    JwtAuthGuard,
  ],
  exports: [VERIFICADOR_JWT, JwtAuthGuard, AuthService],
})
export class AuthModule {}
