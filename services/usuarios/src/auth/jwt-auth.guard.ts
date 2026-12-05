import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { NoAutenticado } from '@delivery/shared';
import { ClaimsJWT, TokenService } from './token.service';

export type RequestAutenticado = Request & { usuario: ClaimsJWT };

/** El "control de pulseras" de una ruta: sin un Bearer token válido, no se pasa. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestAutenticado>();
    const [esquema, token] = (req.headers.authorization ?? '').split(' ');
    if (esquema !== 'Bearer' || !token) {
      throw new NoAutenticado('Falta el token de acceso (header Authorization: Bearer <token>)');
    }
    try {
      req.usuario = await this.tokens.verificar(token);
      return true;
    } catch {
      throw new NoAutenticado('Token inválido o vencido', 'Bearer error="invalid_token"');
    }
  }
}
