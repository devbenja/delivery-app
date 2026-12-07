import { Controller, Delete, Get, HttpCode, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, NoAutenticado, RequestAutenticado } from '@delivery/shared';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { aUsuarioDto, UsuarioDto } from './usuario.mapper';

@Controller('usuarios')
export class UsuariosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  /** "Cerrar todas las sesiones": ningún dispositivo del usuario puede renovar la suya (contrato v0.3.0). */
  @Delete('me/sesiones')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async cerrarTodas(@Req() req: RequestAutenticado): Promise<void> {
    await this.auth.cerrarTodas(req.usuario.sub);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: RequestAutenticado): Promise<UsuarioDto> {
    const usuario = await this.prisma.usuario.findUnique({ where: { id: req.usuario.sub } });
    // Token válido pero el usuario ya no existe (p. ej. cuenta borrada): se trata como no autenticado.
    if (!usuario) throw new NoAutenticado('Token inválido o vencido', 'Bearer error="invalid_token"');
    return aUsuarioDto(usuario);
  }
}
