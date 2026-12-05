import { createPrivateKey, KeyObject } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Identidad, JWT_AUDIENCE, JWT_ISSUER } from '@delivery/shared';
import { SignJWT } from 'jose';
import { APP_CONFIG, AppConfig } from '../config';

/**
 * Emite las "pulseras" (JWT). Firma con la clave PRIVADA, que solo tiene este servicio.
 * La verificación vive en @delivery/shared (VerificadorJwt), la misma que usa el gateway.
 */
@Injectable()
export class TokenService {
  private readonly clavePrivada: KeyObject;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.clavePrivada = createPrivateKey(config.jwtPrivateKeyPem);
  }

  get validezSegundos(): number {
    return this.config.jwtTtlSeconds;
  }

  emitir(identidad: Identidad): Promise<string> {
    return new SignJWT({ rol: identidad.rol })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject(identidad.sub)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.config.jwtTtlSeconds}s`)
      .sign(this.clavePrivada);
  }
}
