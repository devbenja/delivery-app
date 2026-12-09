import { Controller, Get } from '@nestjs/common';
import { CalificacionesService, PromedioDto } from './calificaciones.service';

/** El promedio de cada comercio (contracts/api/catalogo.openapi.yaml v0.5.0). Público. */
@Controller('comercios')
export class CalificacionesController {
  constructor(private readonly calificaciones: CalificacionesService) {}

  @Get('calificaciones')
  listar(): Promise<{ comercios: PromedioDto[] }> {
    return this.calificaciones.listar();
  }
}
