import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { diaEnManagua, diasAntes, diasEntre, esDiaValido } from './libro';
import { GananciasService, type AsientoDto, type MisGananciasDto, type ReporteGananciasDto } from './ganancias.service';

const UUID = { type: 'string', format: 'uuid' } as const;
const MAX_DIAS_REPORTE = 92;

/** El libro contable: contracts/api/pagos.openapi.yaml (v0.4.0). */
@Controller('ganancias')
@UseGuards(JwtAuthGuard)
export class GananciasController {
  private readonly contrato = contratoApi('pagos.openapi.yaml');

  constructor(private readonly ganancias: GananciasService) {}

  @Get('me')
  misGanancias(@Req() req: RequestAutenticado, @Query('dias') dias?: string): Promise<MisGananciasDto> {
    if (req.usuario.rol !== 'REPARTIDOR') throw new ForbiddenException('Solo un repartidor ve sus ganancias');
    const cuantos = dias === undefined ? 7 : Number(dias);
    if (!/^\d+$/.test(dias ?? '7') || cuantos < 1 || cuantos > 31) throw new ValidacionFallida([{ campo: 'dias', mensaje: 'debe ser un entero de 1 a 31' }]);
    return this.ganancias.misGanancias(req.usuario.sub, cuantos);
  }

  @Get('reporte')
  reporte(@Req() req: RequestAutenticado, @Query('desde') desde?: string, @Query('hasta') hasta?: string): Promise<ReporteGananciasDto> {
    if (req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo un ADMIN ve el reporte del libro');
    for (const [campo, valor] of [['desde', desde], ['hasta', hasta]] as const) {
      if (valor !== undefined && !esDiaValido(valor)) throw new ValidacionFallida([{ campo, mensaje: 'debe ser una fecha YYYY-MM-DD' }]);
    }
    const fin = hasta ?? diaEnManagua(new Date());
    const inicio = desde ?? diasAntes(fin, 6);
    if (inicio > fin) throw new ValidacionFallida([{ campo: 'desde', mensaje: 'no puede ser después de hasta' }]);
    if (diasEntre(inicio, fin) > MAX_DIAS_REPORTE) throw new ValidacionFallida([{ campo: 'hasta', mensaje: `el período es de hasta ${MAX_DIAS_REPORTE} días` }]);
    return this.ganancias.reporte(inicio, fin);
  }

  @Post('asientos/:asientoId/reversa')
  revertir(@Req() req: RequestAutenticado, @Param('asientoId') asientoId: string, @Body() body: unknown): Promise<AsientoDto> {
    if (req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo un ADMIN revierte asientos');
    const id = this.contrato.validarValor(UUID, asientoId, 'asientoId');
    if (!id.ok) throw new ValidacionFallida(id.errores);
    const cuerpo = this.contrato.validar('ReversaRequest', body);
    if (!cuerpo.ok) throw new ValidacionFallida(cuerpo.errores);
    return this.ganancias.revertir(asientoId, (body as { motivo: string }).motivo);
  }
}
