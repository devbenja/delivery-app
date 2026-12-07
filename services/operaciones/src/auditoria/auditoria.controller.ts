import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { contratoApi, ErrorDeCampo, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { codificarCursor } from '../cursor';
import { paginacion } from '../mensajes/mensajes.controller';
import { PrismaService } from '../prisma/prisma.service';
import { soloAdmin } from '../solo-admin';

/** El libro de actas: se lee del más nuevo al más viejo. No hay ruta para modificarlo ni borrarlo. */
@Controller('operaciones/auditoria')
@UseGuards(JwtAuthGuard)
export class AuditoriaController {
  private readonly contrato = contratoApi('operaciones.openapi.yaml');

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(@Req() req: RequestAutenticado, @Query('limite') limite: string | undefined, @Query('cursor') cursor: string | undefined) {
    soloAdmin(req);
    const errores: ErrorDeCampo[] = [];
    const pag = paginacion(this.contrato, limite, cursor, errores);
    if (errores.length) throw new ValidacionFallida(errores);

    const filas = await this.prisma.auditoria.findMany({
      where: pag.cursor ? { OR: [{ creadoEn: { lt: pag.cursor.creadoEn } }, { creadoEn: pag.cursor.creadoEn, id: { lt: pag.cursor.id } }] } : {},
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: pag.limite + 1,
    });
    const pagina = filas.slice(0, pag.limite);
    const ultimo = pagina[pagina.length - 1];
    return {
      entradas: pagina.map((e) => ({
        id: e.id,
        actor_id: e.actorId,
        accion: e.accion,
        objetivo: e.objetivo,
        nota: e.nota,
        trace_id: e.traceId,
        creado_en: e.creadoEn.toISOString(),
      })),
      siguiente_cursor: filas.length > pag.limite && ultimo ? codificarCursor({ creadoEn: ultimo.creadoEn, id: ultimo.id }) : null,
    };
  }
}
