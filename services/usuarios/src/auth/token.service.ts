import { createPrivateKey, createPublicKey, KeyObject } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import { APP_CONFIG, AppConfig, JWT_AUDIENCE, JWT_ISSUER } from '../config';
import type { Rol } from '../generated/prisma/client';

export interface ClaimsJWT {
  sub: string;
  rol: Rol;
}

/**
 * Emite y verifica las "pulseras" (JWT).
 * Firma con la clave PRIVADA (solo la tiene este servicio) y verifica con la PÚBLICA.
 */
@Injectable()
export class TokenService {
  private readonly clavePrivada: KeyObject;
  private readonly clavePublica: KeyObject;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.clavePrivada = createPrivateKey(config.jwtPrivateKeyPem);
    this.clavePublica = createPublicKey(this.clavePrivada);
  }

  get validezSegundos(): number {
    return this.config.jwtTtlSeconds;
  }

  emitir(claims: ClaimsJWT): Promise<string> {
    return new SignJWT({ rol: claims.rol })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.config.jwtTtlSeconds}s`)
      .sign(this.clavePrivada);
  }

  /**
   * Verifica firma, emisor, audiencia y vencimiento. Solo acepta RS256: así un token con
   * `alg: none` o firmado con otro algoritmo se rechaza aunque diga lo que diga.
   */
  async verificar(token: string): Promise<ClaimsJWT> {
    const { payload } = await jwtVerify(token, this.clavePublica, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.rol !== 'string') {
      throw new Error('El token no tiene sub o rol');
    }
    return { sub: payload.sub, rol: payload.rol as Rol };
  }
}
