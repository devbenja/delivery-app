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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { traceIdActual } from '../common/trace';
import { AccionComercio, PedidosService } from './pedidos.service';
import { CrearPedidoDto, PedidoDto } from './pedidos.types';

const UUID = { type: 'string', format: 'uuid' } as const;

/**
 * Todas las rutas exigen token (JwtAuthGuard → 401). Las reglas de "quién puede qué"
 * están en contracts/api/pedidos.openapi.yaml (v0.4.0).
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

  // Va antes de ':pedidoId': si no, Nest tomaría "activos" como un id.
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

  private validarId(pedidoId: string) {
    const validacion = this.contrato.validarValor(UUID, pedidoId, 'pedidoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
  }
}
