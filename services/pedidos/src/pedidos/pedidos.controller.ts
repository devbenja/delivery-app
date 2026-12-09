import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { traceIdActual } from '../common/trace';
import type { EstadoPedido } from '../generated/prisma/client';
import { decodificarCursor } from './cursor';
import { ESTADOS } from './maquina-estados';
import { AccionComercio, FiltrosHistorial, hoyEnManagua, PedidosService } from './pedidos.service';
import { CalificacionDto, CalificarPedidoDto, CrearPedidoDto, MetricasDelDiaDto, PaginaPedidosDto, PedidoDto, ResumenDelDiaDto } from './pedidos.types';

const UUID = { type: 'string', format: 'uuid' } as const;
// Los parámetros de GET /pedidos y /pedidos/resumen (v0.5.0). Constantes: Ajv cachea cada esquema por referencia.
const LIMITE = { type: 'integer', minimum: 1, maximum: 50 } as const;
const LISTA_ESTADOS = { type: 'array', minItems: 1, uniqueItems: true, items: { enum: ESTADOS } } as const;
const FECHA_HORA = { type: 'string', format: 'date-time' } as const;
const FECHA = { type: 'string', format: 'date' } as const;
const LIMITE_POR_DEFECTO = 20;

type Consulta = Record<string, string | string[] | undefined>;

/**
 * Todas las rutas exigen token (JwtAuthGuard → 401). Las reglas de "quién puede qué"
 * están en contracts/api/pedidos.openapi.yaml (v0.5.0).
 */
@Controller('pedidos')
@UseGuards(JwtAuthGuard)
export class PedidosController {
  private readonly contrato = contratoApi('pedidos.openapi.yaml');

  constructor(private readonly pedidos: PedidosService) {}

  @Post()
  @HttpCode(201)
  async crear(
    @Req() req: RequestAutenticado,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo un cliente puede crear pedidos');

    const validacion = this.contrato.validar('CrearPedidoRequest', body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const dto = body as CrearPedidoDto;
    if (dto.cliente_id !== sub) throw new ForbiddenException('No puedes crear pedidos a nombre de otro cliente');

    const pedido = await this.pedidos.crear(dto, traceIdActual());
    res.location(`/pedidos/${pedido.id}`);
    return pedido;
  }

  /** Historial paginado por cursor: el cliente ve los suyos; el comercio, los de su negocio ya pagados. */
  @Get()
  async listar(@Req() req: RequestAutenticado, @Query() q: Consulta): Promise<PaginaPedidosDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE' && rol !== 'COMERCIO' && rol !== 'ADMIN') throw new ForbiddenException(`El rol ${rol} no tiene historial de pedidos`);
    return this.pedidos.historial({ rol, id: sub }, this.filtrosDe(q));
  }

  // "resumen" y "activos" van antes de ':pedidoId': si no, Nest los tomaría como un id.
  @Get('resumen')
  async resumen(@Req() req: RequestAutenticado, @Query('fecha') fecha?: string): Promise<ResumenDelDiaDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'COMERCIO') throw new ForbiddenException('Solo un comercio ve el resumen de su día');
    if (fecha !== undefined) this.validar(FECHA, fecha, 'fecha');
    return this.pedidos.resumenDelDia(sub, fecha ?? hoyEnManagua());
  }

  /** Métricas del día de toda la plataforma: solo el panel de administración (v0.7.0). */
  @Get('metricas')
  async metricas(@Req() req: RequestAutenticado, @Query('fecha') fecha?: string): Promise<MetricasDelDiaDto> {
    if (req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo un administrador ve las métricas de la plataforma');
    if (fecha !== undefined) this.validar(FECHA, fecha, 'fecha');
    return this.pedidos.metricasDelDia(fecha ?? hoyEnManagua());
  }

  @Get('activos')
  async activos(@Req() req: RequestAutenticado): Promise<{ pedidos: PedidoDto[] }> {
    const { sub, rol } = req.usuario;
    if (rol !== 'COMERCIO') throw new ForbiddenException('Solo un comercio ve sus pedidos en curso');
    return { pedidos: await this.pedidos.activosDelComercio(sub) };
  }

  @Get(':pedidoId')
  async obtener(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    // El repartidor ve lo suyo en despacho (seguimiento y asignación), no aquí.
    if (rol === 'REPARTIDOR') throw new ForbiddenException('El rol REPARTIDOR no consulta pedidos en este servicio');

    this.validarId(pedidoId);

    const pedido = await this.pedidos.obtener(pedidoId);
    // Un pedido ajeno responde igual que uno inexistente: así no se revela qué ids existen.
    const ajeno = (rol === 'CLIENTE' && pedido?.cliente_id !== sub) || (rol === 'COMERCIO' && pedido?.comercio_id !== sub);
    if (!pedido || ajeno) throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    return pedido;
  }

  // ───── Calificaciones (v0.8.0, docs/adr/016-calificaciones-y-propinas.md) ─────

  /** Solo el cliente dueño, una vez, con el pedido ENTREGADO y hasta 7 días después. */
  @Post(':pedidoId/calificacion')
  async calificar(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string, @Body() body: unknown): Promise<CalificacionDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo el cliente califica su pedido');
    this.validarId(pedidoId);
    const cuerpo = this.contrato.validar('CalificarPedidoRequest', body);
    if (!cuerpo.ok) throw new ValidacionFallida(cuerpo.errores);

    const r = await this.pedidos.calificar(sub, pedidoId, body as CalificarPedidoDto, traceIdActual());
    if (r.tipo === 'no-existe') throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    if (r.tipo === 'no-se-puede') throw new ConflictException(`El pedido ${pedidoId} no se puede calificar: ${r.motivo}`);
    return r.calificacion;
  }

  @Get(':pedidoId/calificacion')
  async calificacion(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<CalificacionDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE' && rol !== 'ADMIN') throw new ForbiddenException('Solo el cliente o un ADMIN ven la calificación');
    this.validarId(pedidoId);
    const c = await this.pedidos.calificacionDe(pedidoId);
    if (!c || (rol === 'CLIENTE' && c.clienteId !== sub)) throw new NotFoundException(`El pedido ${pedidoId} no tiene calificación`);
    return c.calificacion;
  }

  /** Solo el cliente dueño, antes de pagar. Dispara las compensaciones de la saga (pedido.cancelado.v1). */
  @Post(':pedidoId/cancelar')
  @HttpCode(200)
  async cancelar(
    @Req() req: RequestAutenticado,
    @Param('pedidoId') pedidoId: string,
  ): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo el cliente puede cancelar su pedido');

    this.validarId(pedidoId);

    const resultado = await this.pedidos.cancelarPorCliente(sub, pedidoId, traceIdActual());
    if (resultado.tipo === 'no-existe') throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    if (resultado.tipo === 'no-cancelable') {
      throw new ConflictException(`El pedido ${pedidoId} no se puede cancelar: está ${resultado.estado}`);
    }
    return resultado.pedido;
  }

  // ───── Lo que hace el comercio (v0.4.0): cada acción es un paso de la máquina de estados ─────

  @Post(':pedidoId/aceptar')
  @HttpCode(200)
  aceptar(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    return this.accionDelComercio(req, pedidoId, 'aceptar');
  }

  @Post(':pedidoId/rechazar')
  @HttpCode(200)
  rechazar(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    return this.accionDelComercio(req, pedidoId, 'rechazar');
  }

  @Post(':pedidoId/listo')
  @HttpCode(200)
  listo(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    return this.accionDelComercio(req, pedidoId, 'listo');
  }

  private async accionDelComercio(req: RequestAutenticado, pedidoId: string, accion: AccionComercio): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'COMERCIO') throw new ForbiddenException(`Solo el comercio del pedido puede ${accion}lo`);
    this.validarId(pedidoId);

    const resultado = await this.pedidos.accionDelComercio(sub, pedidoId, accion, traceIdActual());
    if (resultado.tipo === 'no-existe') throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    if (resultado.tipo === 'invalido') {
      throw new ConflictException(`No se puede ${accion} el pedido ${pedidoId}: está ${resultado.estado}`);
    }
    return resultado.pedido;
  }

  /** Valida el query string de GET /pedidos contra el contrato y lo convierte en filtros. */
  private filtrosDe(q: Consulta): FiltrosHistorial {
    const uno = (campo: string): string | undefined => {
      const valor = q[campo];
      if (Array.isArray(valor)) throw new ValidacionFallida([{ campo, mensaje: 'se envió más de una vez' }]);
      return valor;
    };
    const filtros: FiltrosHistorial = { limite: LIMITE_POR_DEFECTO };

    const limite = uno('limite');
    if (limite !== undefined) {
      // El query string siempre es texto: "10" es un número, "diez" o "1.5" no.
      const numero = /^\d+$/.test(limite) ? Number(limite) : limite;
      this.validar(LIMITE, numero, 'limite');
      filtros.limite = numero as number;
    }
    const estado = uno('estado');
    if (estado !== undefined) {
      const estados = estado.split(',');
      this.validar(LISTA_ESTADOS, estados, 'estado');
      filtros.estados = estados as EstadoPedido[];
    }
    for (const campo of ['desde', 'hasta'] as const) {
      const valor = uno(campo);
      if (valor === undefined) continue;
      this.validar(FECHA_HORA, valor, campo);
      filtros[campo] = new Date(valor);
    }
    const cursor = uno('cursor');
    if (cursor !== undefined) {
      const marcapaginas = decodificarCursor(cursor);
      if (!marcapaginas) throw new ValidacionFallida([{ campo: 'cursor', mensaje: 'no es un cursor válido: usa el siguiente_cursor de la página anterior' }]);
      filtros.cursor = marcapaginas;
    }
    return filtros;
  }

  private validar(schema: object, valor: unknown, campo: string) {
    const v = this.contrato.validarValor(schema, valor, campo);
    if (!v.ok) throw new ValidacionFallida(v.errores);
  }

  private validarId(pedidoId: string) {
    const validacion = this.contrato.validarValor(UUID, pedidoId, 'pedidoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
  }
}
