import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Directorio público de comercios (contracts/api/usuarios.openapi.yaml v0.2.0): la app del cliente
 * muestra dónde se puede pedir. Solo id y nombre: el email y el resto de la cuenta no salen de acá.
 */
@Controller('comercios')
export class ComerciosController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(): Promise<{ comercios: { id: string; nombre: string }[] }> {
    const comercios = await this.prisma.usuario.findMany({
      where: { rol: 'COMERCIO' },
      select: { id: true, nombre: true },
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    });
    return { comercios };
  }
}
