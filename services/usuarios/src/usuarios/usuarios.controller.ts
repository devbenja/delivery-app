import { Controller, Delete, ForbiddenException, Get, HttpCode, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, NoAutenticado, RequestAutenticado, ROLES, ValidacionFallida, type Rol } from '@delivery/shared';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { aUsuarioDto, UsuarioDto } from './usuario.mapper';

@Controller('usuarios')
export class UsuariosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  /** Cuentas de un rol, para el panel de administración (contrato v0.4.0). Nunca el hash de la contraseña. */
  @Get()
  @UseGuards(JwtAuthGuard)
  async listar(@Req() req: RequestAutenticado, @Query('rol') rol?: string, @Query('limite') limite?: string): Promise<{ usuarios: UsuarioDto[] }> {
    if (req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo un administrador puede listar cuentas');
    const errores: { campo: string; mensaje: string }[] = [];
    if (!(ROLES as readonly string[]).includes(rol ?? '')) errores.push({ campo: 'rol', mensaje: `debe ser uno de ${ROLES.join(', ')}` });
    const cuantos = limite === undefined ? 200 : Number(limite);
    if (!Number.isInteger(cuantos) || cuantos < 1 || cuantos > 500) errores.push({ campo: 'limite', mensaje: 'debe ser un entero entre 1 y 500' });
    if (errores.length) throw new ValidacionFallida(errores);

    const usuarios = await this.prisma.usuario.findMany({ where: { rol: rol as Rol }, orderBy: [{ nombre: 'asc' }, { id: 'asc' }], take: cuantos });
    return { usuarios: usuarios.map(aUsuarioDto) };
  }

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
