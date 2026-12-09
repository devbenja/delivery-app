import { Body, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { ClaveEnProceso } from './idempotencia.service';
import { PagosService } from './pagos.service';
import type { PagarDto, PagoDto, PropinaDto, PropinasRecibidasDto } from './pagos.types';

const UUID = { type: 'string', format: 'uuid' } as const;

/** Reglas de contracts/api/pagos.openapi.yaml (v0.3.0). */
@Controller('pagos')
@UseGuards(JwtAuthGuard)
export class PagosController {
  private readonly contrato = contratoApi('pagos.openapi.yaml');

  constructor(private readonly pagos: PagosService) {}

  @Post()
  async pagar(
    @Req() req: RequestAutenticado,
    @Headers('idempotency-key') clave: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PagoDto> {
    if (req.usuario.rol !== 'CLIENTE') throw new ForbiddenException('Solo un cliente puede pagar pedidos');
    this.validar(UUID, clave, 'Idempotency-Key');
    const cuerpo = this.contrato.validar('PagarRequest', body);
    if (!cuerpo.ok) throw new ValidacionFallida(cuerpo.errores);

    try {
      const { codigo, pago, repetida } = await this.pagos.pagar(req.usuario.sub, clave!, body as PagarDto, req.headers.authorization!);
      res.status(codigo).location(`/pagos/${pago.id}`);
      if (repetida) res.setHeader('Idempotent-Replayed', 'true');
      return pago;
    } catch (err) {
      if (err instanceof ClaveEnProceso) res.setHeader('Retry-After', '1');
      throw err;
    }
  }

  /** (v0.3.0) La propina: después de la entrega, idempotente como un pago. */
  @Post('propinas')
  async dejarPropina(
    @Req() req: RequestAutenticado,
    @Headers('idempotency-key') clave: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PagoDto> {
    if (req.usuario.rol !== 'CLIENTE') throw new ForbiddenException('Solo un cliente deja propinas');
    this.validar(UUID, clave, 'Idempotency-Key');
    const cuerpo = this.contrato.validar('PropinaRequest', body);
    if (!cuerpo.ok) throw new ValidacionFallida(cuerpo.errores);

    try {
      const { codigo, pago, repetida } = await this.pagos.dejarPropina(req.usuario.sub, clave!, body as PropinaDto, req.headers.authorization!);
      res.status(codigo).location(`/pagos/${pago.id}`);
      if (repetida) res.setHeader('Idempotent-Replayed', 'true');
      return pago;
    } catch (err) {
      if (err instanceof ClaveEnProceso) res.setHeader('Retry-After', '1');
      throw err;
    }
  }

  /** (v0.3.0) Las propinas del repartidor. Va antes de `:pagoId` para que "propinas" no se tome por un id. */
  @Get('propinas/recibidas')
  propinasRecibidas(@Req() req: RequestAutenticado): Promise<PropinasRecibidasDto> {
    if (req.usuario.rol !== 'REPARTIDOR') throw new ForbiddenException('Solo un repartidor ve sus propinas');
    return this.pagos.propinasRecibidas(req.usuario.sub);
  }

  @Get(':pagoId')
  async obtener(@Req() req: RequestAutenticado, @Param('pagoId') pagoId: string): Promise<PagoDto> {
    if (req.usuario.rol !== 'CLIENTE' && req.usuario.rol !== 'ADMIN') throw new ForbiddenException('Solo el cliente o un ADMIN pueden ver pagos');
    this.validar(UUID, pagoId, 'pagoId');
    const pago = await this.pagos.obtener(pagoId, req.usuario);
    if (!pago) throw new NotFoundException(`No existe el pago ${pagoId}`);
    return pago;
  }

  private validar(esquema: object, valor: unknown, campo: string) {
    if (valor === undefined) throw new ValidacionFallida([{ campo, mensaje: 'es obligatorio' }]);
    const v = this.contrato.validarValor(esquema, valor, campo);
    if (!v.ok) throw new ValidacionFallida(v.errores);
  }
}
