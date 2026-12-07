import { ForbiddenException } from '@nestjs/common';
import type { RequestAutenticado } from '@delivery/shared';

/**
 * Las llaves del edificio (RBAC): el token dice qué llave tienes (tu rol), y la torre de control solo abre con
 * la de ADMIN. El gateway ya lo controla, pero el servicio lo vuelve a mirar: no confía en que lo llamen bien.
 */
export function soloAdmin(req: RequestAutenticado): string {
  if (req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo un administrador puede usar la torre de control');
  return req.usuario.sub;
}
