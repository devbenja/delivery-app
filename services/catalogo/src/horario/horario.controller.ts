import { Body, Controller, ForbiddenException, Get, Put, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { problemasDeLaSemana, Semana } from './horario';
import { HorarioComercioDto, HorarioService, ListaHorariosDto } from './horario.service';

/** Horario semanal (contracts/api/catalogo.openapi.yaml v0.2.0). */
@Controller('comercios')
export class HorarioController {
  private readonly contrato = contratoApi('catalogo.openapi.yaml');

  constructor(private readonly horarios: HorarioService) {}

  /** Público: la app del cliente pinta "Abierto" / "Cerrado". */
  @Get('horarios')
  listar(): Promise<ListaHorariosDto> {
    return this.horarios.listar();
  }

  @Get('me/horario')
  @UseGuards(JwtAuthGuard)
  miHorario(@Req() req: RequestAutenticado): Promise<HorarioComercioDto> {
    return this.horarios.deComercio(this.comercioDe(req));
  }

  @Put('me/horario')
  @UseGuards(JwtAuthGuard)
  guardar(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<HorarioComercioDto> {
    const comercioId = this.comercioDe(req);
    const v = this.contrato.validar('GuardarHorarioRequest', body);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    const { semana } = body as { semana: Semana };
    const problemas = problemasDeLaSemana(semana);
    if (problemas.length) throw new ValidacionFallida(problemas);
    return this.horarios.guardar(comercioId, semana);
  }

  /** El comercio sale del token, nunca del cuerpo. El gateway ya filtra por rol; aquí se vuelve a mirar. */
  private comercioDe(req: RequestAutenticado): string {
    if (req.usuario.rol !== 'COMERCIO') throw new ForbiddenException('Solo un comercio tiene horario');
    return req.usuario.sub;
  }
}
