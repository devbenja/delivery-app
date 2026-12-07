import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { contratoApi, ErrorDeCampo, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { decodificarCursor } from '../cursor';
import type { EstadoMensaje } from '../generated/prisma/client';
import { soloAdmin } from '../solo-admin';
import { FiltrosMensajes, MensajesService } from './mensajes.service';

const UUID = { type: 'string', format: 'uuid' } as const;
const ESTADO = { type: 'string', enum: ['PENDIENTE', 'REPROCESADO', 'DESCARTADO'] } as const;
const COLA = { type: 'string', pattern: '^[a-z0-9.-]{1,100}$' } as const;
const LIMITE = { type: 'integer', minimum: 1, maximum: 50 } as const;
const CURSOR = { type: 'string', maxLength: 200 } as const;

/** Los query params llegan como texto: se convierte solo si parece un número ("abc" se valida tal cual). */
export const numeroSiParece = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

/** Valida `limite` y `cursor` de una lista paginada (compartido con la auditoría). */
export function paginacion(contrato: ReturnType<typeof contratoApi>, limite: string | undefined, cursor: string | undefined, errores: ErrorDeCampo[]) {
  const limiteFinal = limite === undefined ? 20 : numeroSiParece(limite);
  const v = contrato.validarValor(LIMITE, limiteFinal, 'limite');
  if (!v.ok) errores.push(...v.errores);
  let marca;
  if (cursor !== undefined) {
    const c = contrato.validarValor(CURSOR, cursor, 'cursor');
    marca = c.ok ? decodificarCursor(cursor) : null;
    if (!marca) errores.push({ campo: 'cursor', mensaje: 'no es un cursor válido: usa el siguiente_cursor de la página anterior' });
  }
  return { limite: limiteFinal as number, cursor: marca ?? undefined };
}

@Controller('operaciones/mensajes-fallidos')
@UseGuards(JwtAuthGuard)
export class MensajesController {
  private readonly contrato = contratoApi('operaciones.openapi.yaml');

  constructor(private readonly mensajes: MensajesService) {}

  @Get()
  listar(
    @Req() req: RequestAutenticado,
    @Query('estado') estado: string | undefined,
    @Query('cola') cola: string | undefined,
    @Query('limite') limite: string | undefined,
    @Query('cursor') cursor: string | undefined,
  ) {
    soloAdmin(req);
    const errores: ErrorDeCampo[] = [];
    const estadoFinal = estado ?? 'PENDIENTE';
    const ve = this.contrato.validarValor(ESTADO, estadoFinal, 'estado');
    if (!ve.ok) errores.push(...ve.errores);
    if (cola !== undefined) {
      const vc = this.contrato.validarValor(COLA, cola, 'cola');
      if (!vc.ok) errores.push(...vc.errores);
    }
    const pag = paginacion(this.contrato, limite, cursor, errores);
    if (errores.length) throw new ValidacionFallida(errores);

    const filtros: FiltrosMensajes = { estado: estadoFinal as EstadoMensaje, cola, ...pag };
    return this.mensajes.listar(filtros);
  }

  @Get(':id')
  obtener(@Req() req: RequestAutenticado, @Param('id') id: string) {
    soloAdmin(req);
    this.validarId(id);
    return this.mensajes.obtener(id);
  }

  @Post(':id/reprocesar')
  @HttpCode(200)
  reprocesar(@Req() req: RequestAutenticado, @Param('id') id: string, @Body() body: unknown) {
    const actor = soloAdmin(req);
    this.validarId(id);
    // El cuerpo es opcional: sin cuerpo, Express deja {} (o undefined).
    const datos = body === undefined || body === null || (typeof body === 'object' && Object.keys(body).length === 0) ? {} : body;
    const v = this.contrato.validar('ResolverRequest', datos);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    return this.mensajes.reprocesar(id, actor, (datos as { nota?: string }).nota ?? null);
  }

  @Post(':id/descartar')
  @HttpCode(200)
  descartar(@Req() req: RequestAutenticado, @Param('id') id: string, @Body() body: unknown) {
    const actor = soloAdmin(req);
    this.validarId(id);
    const v = this.contrato.validar('DescartarRequest', body ?? {});
    if (!v.ok) throw new ValidacionFallida(v.errores.length ? v.errores : [{ campo: 'nota', mensaje: 'es obligatorio' }]);
    return this.mensajes.descartar(id, actor, (body as { nota: string }).nota);
  }

  private validarId(id: string) {
    const v = this.contrato.validarValor(UUID, id, 'id');
    if (!v.ok) throw new ValidacionFallida(v.errores);
  }
}
