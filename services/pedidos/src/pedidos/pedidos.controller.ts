import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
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
import { traceIdDesde } from '../common/trace';
import { PedidosService } from './pedidos.service';
import { CrearPedidoDto, PedidoDto } from './pedidos.types';

const UUID = { type: 'string', format: 'uuid' } as const;

/**
 * Todas las rutas exigen token (JwtAuthGuard → 401). Las reglas de "quién puede qué"
 * están en contracts/api/pedidos.openapi.yaml (v0.3.0).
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
    @Headers('traceparent') traceparent: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo un cliente puede crear pedidos');

    const validacion = this.contrato.validar('CrearPedidoRequest', body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const dto = body as CrearPedidoDto;
    if (dto.cliente_id !== sub) throw new ForbiddenException('No puedes crear pedidos a nombre de otro cliente');

    const pedido = await this.pedidos.crear(dto, traceIdDesde(traceparent));
    res.location(`/pedidos/${pedido.id}`);
    return pedido;
  }

  @Get(':pedidoId')
  async obtener(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    // Comercio y repartidor todavía no tienen relación con los pedidos: cuando exista, verán los suyos.
    if (rol !== 'CLIENTE' && rol !== 'ADMIN') throw new ForbiddenException(`El rol ${rol} todavía no puede consultar pedidos`);

    const validacion = this.contrato.validarValor(UUID, pedidoId, 'pedidoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const pedido = await this.pedidos.obtener(pedidoId);
    // Un pedido ajeno responde igual que uno inexistente: así no se revela qué ids existen.
    if (!pedido || (rol === 'CLIENTE' && pedido.cliente_id !== sub)) {
      throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    }
    return pedido;
  }

  /** Solo el cliente dueño, antes de pagar. Dispara las compensaciones de la saga (pedido.cancelado.v1). */
  @Post(':pedidoId/cancelar')
  @HttpCode(200)
  async cancelar(
    @Req() req: RequestAutenticado,
    @Param('pedidoId') pedidoId: string,
    @Headers('traceparent') traceparent: string | undefined,
  ): Promise<PedidoDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo el cliente puede cancelar su pedido');

    const validacion = this.contrato.validarValor(UUID, pedidoId, 'pedidoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const resultado = await this.pedidos.cancelarPorCliente(sub, pedidoId, traceIdDesde(traceparent));
    if (resultado.tipo === 'no-existe') throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    if (resultado.tipo === 'no-cancelable') {
      throw new ConflictException(`El pedido ${pedidoId} no se puede cancelar: está ${resultado.estado}`);
    }
    return resultado.pedido;
  }
}
