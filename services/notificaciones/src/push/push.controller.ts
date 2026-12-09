import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import type { TipoNotificacion } from '../generated/prisma/client';
import { PushService } from './push.service';
import { AVISOS_DEL_ROL, ROLES_CON_CELULAR, type RolConCelular } from './tipos';

/** Celulares y preferencias (contracts/api/notificaciones.openapi.yaml v0.2.0). Solo clientes y repartidores. */
@Controller('notificaciones')
@UseGuards(JwtAuthGuard)
export class PushController {
  private readonly contrato = contratoApi('notificaciones.openapi.yaml');

  constructor(private readonly push: PushService) {}

  private rol(req: RequestAutenticado): RolConCelular {
    if (!ROLES_CON_CELULAR.includes(req.usuario.rol)) throw new ForbiddenException('Los avisos al celular son para clientes y repartidores');
    return req.usuario.rol as RolConCelular;
  }

  private validar(esquema: string, cuerpo: unknown) {
    const v = this.contrato.validar(esquema, cuerpo);
    if (!v.ok) throw new ValidacionFallida(v.errores);
  }

  @Post('dispositivos')
  @HttpCode(204)
  async registrar(@Req() req: RequestAutenticado, @Body() cuerpo: unknown): Promise<void> {
    const rol = this.rol(req);
    this.validar('RegistrarDispositivoRequest', cuerpo);
    const { token, plataforma } = cuerpo as { token: string; plataforma: 'ios' | 'android' };
    await this.push.registrar(req.usuario.sub, rol, token, plataforma);
  }

  @Delete('dispositivos/:token')
  @HttpCode(204)
  async darDeBaja(@Req() req: RequestAutenticado, @Param('token') token: string): Promise<void> {
    this.rol(req);
    const v = this.contrato.validar('PushToken', token);
    if (!v.ok) throw new ValidacionFallida(v.errores.map((e) => ({ ...e, campo: 'token' })));
    await this.push.darDeBaja(req.usuario.sub, token);
  }

  @Get('preferencias')
  async preferencias(@Req() req: RequestAutenticado) {
    return { preferencias: await this.push.preferencias(req.usuario.sub, this.rol(req)) };
  }

  @Put('preferencias')
  async cambiar(@Req() req: RequestAutenticado, @Body() cuerpo: unknown) {
    const rol = this.rol(req);
    this.validar('CambiarPreferenciasRequest', cuerpo);
    const cambios = (cuerpo as { preferencias: Record<string, boolean> }).preferencias;
    const delRol = new Set<string>(AVISOS_DEL_ROL[rol].map((a) => a.tipo));
    const ajenos = Object.keys(cambios).filter((t) => !delRol.has(t));
    if (ajenos.length) throw new ValidacionFallida(ajenos.map((t) => ({ campo: `preferencias.${t}`, mensaje: `no es un aviso para ${rol === 'CLIENTE' ? 'clientes' : 'repartidores'}` })));
    return { preferencias: await this.push.cambiar(req.usuario.sub, rol, cambios as Partial<Record<TipoNotificacion, boolean>>) };
  }
}
