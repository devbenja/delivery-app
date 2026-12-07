import { Controller, Get, Query } from '@nestjs/common';
import { contratoApi, ValidacionFallida } from '@delivery/shared';
import type { ResultadoBusquedaDto } from '../productos/productos.types';
import { BusquedaService } from './busqueda.service';

const LIMITE_POR_DEFECTO = 20;
// Los mismos límites que los parámetros de GET /productos/buscar en contracts/api/catalogo.openapi.yaml (v0.3.0).
const ESQUEMA_Q = { type: 'string', minLength: 2, maxLength: 80 } as const;
const ESQUEMA_LIMITE = { type: 'integer', minimum: 1, maximum: 50 } as const;

/** Buscar productos en todos los comercios (público). */
@Controller('productos')
export class BusquedaController {
  private readonly contrato = contratoApi('catalogo.openapi.yaml');

  constructor(private readonly busqueda: BusquedaService) {}

  @Get('buscar')
  async buscar(@Query('q') qCruda: unknown, @Query('limite') limiteCrudo: unknown): Promise<ResultadoBusquedaDto> {
    // Un parámetro repetido (?q=a&q=b) llega como lista: no es un texto, y se rechaza.
    const q = typeof qCruda === 'string' ? qCruda.trim() : qCruda;
    this.validar(ESQUEMA_Q, q, 'q');

    let limite = LIMITE_POR_DEFECTO;
    if (limiteCrudo !== undefined) {
      limite = typeof limiteCrudo === 'string' && /^-?\d+$/.test(limiteCrudo) ? Number(limiteCrudo) : NaN;
      this.validar(ESQUEMA_LIMITE, Number.isNaN(limite) ? limiteCrudo : limite, 'limite');
    }

    return { q: q as string, productos: await this.busqueda.buscar(q as string, limite) };
  }

  private validar(esquema: object, valor: unknown, campo: string) {
    const validacion = this.contrato.validarValor(esquema, valor, campo);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
  }
}
