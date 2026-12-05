// Verificación de los JWT que emite el servicio de usuarios (contrato `ClaimsJWT` de usuarios.openapi.yaml).
// Un solo lugar para las reglas: firma RS256, emisor, audiencia, vencimiento y claims obligatorios.
import { createPublicKey, KeyObject } from 'node:crypto';
import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { jwtVerify } from 'jose';
import { NoAutenticado } from './problem-details';

/** Quién emite los tokens y para quién son válidos. */
export const JWT_ISSUER = 'delivery-app/usuarios';
export const JWT_AUDIENCE = 'delivery-app';

export const ROLES = ['CLIENTE', 'COMERCIO', 'REPARTIDOR', 'ADMIN'] as const;
export type Rol = (typeof ROLES)[number];

/** Lo que el token dice de quien lo trae. */
export interface Identidad {
  sub: string;
  rol: Rol;
}

const esRol = (valor: unknown): valor is Rol => (ROLES as readonly unknown[]).includes(valor);

/**
 * El "control de pulseras". Se crea con la clave PÚBLICA (o con la privada, de la que se deriva la pública).
 * Solo acepta RS256: un token con `alg: none` o firmado con otro algoritmo se rechaza.
 */
export class VerificadorJwt {
  private readonly clavePublica: KeyObject;

  constructor(clavePem: string) {
    this.clavePublica = createPublicKey(clavePem);
  }

  /** Lee el header `Authorization: Bearer <token>` y verifica el token. Lanza NoAutenticado si algo falla. */
  verificarAuthorization(authorization: string | undefined): Promise<Identidad> {
    const [esquema, token] = (authorization ?? '').split(' ');
    if (esquema !== 'Bearer' || !token) {
      throw new NoAutenticado('Falta el token de acceso (header Authorization: Bearer <token>)');
    }
    return this.verificarToken(token);
  }

  async verificarToken(token: string): Promise<Identidad> {
    try {
      const { payload } = await jwtVerify(token, this.clavePublica, {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'iat'],
      });
      if (typeof payload.sub !== 'string' || !esRol(payload.rol)) throw new Error('El token no tiene sub o rol válidos');
      return { sub: payload.sub, rol: payload.rol };
    } catch {
      throw new NoAutenticado('Token inválido o vencido', 'Bearer error="invalid_token"');
    }
  }
}

/** Token de inyección: cada servicio provee su VerificadorJwt con su clave. */
export const VERIFICADOR_JWT = Symbol('VERIFICADOR_JWT');

export type RequestAutenticado = Request & { usuario: Identidad };

/** Guard de NestJS: sin un Bearer token válido, la ruta no se ejecuta (401). Deja la identidad en `req.usuario`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(VERIFICADOR_JWT) private readonly verificador: VerificadorJwt) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestAutenticado>();
    req.usuario = await this.verificador.verificarAuthorization(req.headers.authorization);
    return true;
  }
}
