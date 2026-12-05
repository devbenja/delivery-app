import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, RequestAutenticado } from '../auth/jwt-auth.guard';
import { NoAutenticado } from '@delivery/shared';
import { PrismaService } from '../prisma/prisma.service';
import { aUsuarioDto, UsuarioDto } from './usuario.mapper';

@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: RequestAutenticado): Promise<UsuarioDto> {
    const usuario = await this.prisma.usuario.findUnique({ where: { id: req.usuario.sub } });
    // Token válido pero el usuario ya no existe (p. ej. cuenta borrada): se trata como no autenticado.
    if (!usuario) throw new NoAutenticado('Token inválido o vencido', 'Bearer error="invalid_token"');
    return aUsuarioDto(usuario);
  }
}
