import { Controller, Get, HttpCode, NotFoundException, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { contratoApi, ErrorDeCampo, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { BandejaService, ListaNotificacionesDto } from './bandeja.service';

const UUID = { type: 'string', format: 'uuid' } as const;
const ESTADO = { type: 'string', enum: ['no_leidas', 'todas'] } as const;
const LIMITE = { type: 'integer', minimum: 1, maximum: 100 } as const;

/** Cada persona ve y marca solo sus avisos: el destinatario es el `sub` del token. */
@Controller('notificaciones')
@UseGuards(JwtAuthGuard)
export class NotificacionesController {
  private readonly contrato = contratoApi('notificaciones.openapi.yaml');

  constructor(private readonly bandeja: BandejaService) {}

  @Get()
  async listar(
    @Req() req: RequestAutenticado,
    @Query('estado') estado: string | undefined,
    @Query('limite') limite: string | undefined,
  ): Promise<ListaNotificacionesDto> {
    const estadoFinal = estado ?? 'no_leidas';
    // Los query params llegan como texto: se convierte solo si parece un número; si no ("abc"),
    // se valida el texto tal cual y el contrato da un único error claro ("debe ser entero").
    const limiteFinal = limite === undefined ? 50 : /^-?\d+(\.\d+)?$/.test(limite) ? Number(limite) : limite;

    const errores: ErrorDeCampo[] = [];
    for (const [esquema, valor, campo] of [
      [ESTADO, estadoFinal, 'estado'],
      [LIMITE, limiteFinal, 'limite'],
    ] as const) {
      const v = this.contrato.validarValor(esquema, valor, campo);
      if (!v.ok) errores.push(...v.errores);
    }
    if (errores.length) throw new ValidacionFallida(errores);

    return this.bandeja.listar(req.usuario.sub, estadoFinal as 'no_leidas' | 'todas', limiteFinal as number);
  }

  @Put(':notificacionId/leida')
  @HttpCode(204)
  async marcarLeida(@Req() req: RequestAutenticado, @Param('notificacionId') id: string): Promise<void> {
    const v = this.contrato.validarValor(UUID, id, 'notificacionId');
    if (!v.ok) throw new ValidacionFallida(v.errores);

    if (!(await this.bandeja.marcarLeida(req.usuario.sub, id))) throw new NotFoundException(`No existe el aviso ${id}`);
  }
}
