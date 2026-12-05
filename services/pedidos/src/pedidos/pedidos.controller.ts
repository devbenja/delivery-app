import { Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ValidacionFallida } from '../common/problem-details';
import { traceIdDesde } from '../common/trace';
import { pedidosApiContract } from '../contracts/contract-validator';
import { PedidosService } from './pedidos.service';
import { CrearPedidoDto, PedidoDto } from './pedidos.types';

const UUID = { type: 'string', format: 'uuid' } as const;

@Controller('pedidos')
export class PedidosController {
  private readonly contrato = pedidosApiContract();

  constructor(private readonly pedidos: PedidosService) {}

  @Post()
  @HttpCode(201)
  async crear(
    @Body() body: unknown,
    @Headers('traceparent') traceparent: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PedidoDto> {
    const validacion = this.contrato.validar('CrearPedidoRequest', body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const pedido = await this.pedidos.crear(body as CrearPedidoDto, traceIdDesde(traceparent));
    res.location(`/pedidos/${pedido.id}`);
    return pedido;
  }

  @Get(':pedidoId')
  async obtener(@Param('pedidoId') pedidoId: string): Promise<PedidoDto> {
    const validacion = this.contrato.validarValor(UUID, pedidoId, 'pedidoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);

    const pedido = await this.pedidos.obtener(pedidoId);
    if (!pedido) throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    return pedido;
  }
}
