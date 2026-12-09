// Fase 22: la gestión de cupones (COMERCIO y ADMIN) y la vista previa del carrito (CLIENTE).
// contracts/api/pedidos.openapi.yaml v0.9.0.
import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { CuponesService } from './cupones.service';
import { CrearCuponDto, CuponAplicableDto, CuponDto, ValidarCuponDto } from './cupones.types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('cupones')
@UseGuards(JwtAuthGuard)
export class CuponesController {
  private readonly contrato = contratoApi('pedidos.openapi.yaml');

  constructor(private readonly cupones: CuponesService) {}

  @Post()
  @HttpCode(201)
  async crear(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<CuponDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'COMERCIO' && rol !== 'ADMIN') throw new ForbiddenException('Solo un comercio o un administrador crea cupones');
    const v = this.contrato.validar('CrearCuponRequest', body);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    const dto = body as CrearCuponDto;

    let comercioId: string | null;
    if (rol === 'COMERCIO') {
      if (dto.comercio_id !== undefined && dto.comercio_id !== sub) throw new ForbiddenException('Un comercio solo crea cupones de su negocio');
      comercioId = sub;
    } else {
      comercioId = dto.comercio_id ?? null;
    }

    // Lo que el esquema no puede decir solo.
    const errores: { campo: string; mensaje: string }[] = [];
    if (dto.tipo === 'PORCENTAJE' && dto.valor > 100) errores.push({ campo: 'valor', mensaje: 'un porcentaje va de 1 a 100' });
    if (dto.tipo === 'MONTO_FIJO' && dto.tope_centavos !== undefined) errores.push({ campo: 'tope_centavos', mensaje: 'solo un cupón de porcentaje tiene tope' });
    const desde = dto.vigente_desde ? new Date(dto.vigente_desde) : new Date();
    const hasta = new Date(dto.vigente_hasta);
    if (hasta <= desde) errores.push({ campo: 'vigente_hasta', mensaje: 'debe ser posterior a vigente_desde' });
    else if (hasta <= new Date()) errores.push({ campo: 'vigente_hasta', mensaje: 'ya pasó' });
    if (errores.length > 0) throw new ValidacionFallida(errores);

    return this.cupones.crear(dto, comercioId, sub);
  }

  @Get()
  async listar(@Req() req: RequestAutenticado): Promise<{ cupones: CuponDto[] }> {
    const { sub, rol } = req.usuario;
    if (rol === 'COMERCIO') return { cupones: await this.cupones.listar(sub) };
    if (rol === 'ADMIN') return { cupones: await this.cupones.listar(null) };
    throw new ForbiddenException('Solo un comercio o un administrador ve los cupones');
  }

  @Post('validar')
  @HttpCode(200)
  async validar(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<CuponAplicableDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'CLIENTE') throw new ForbiddenException('Solo un cliente aplica cupones');
    const v = this.contrato.validar('ValidarCuponRequest', body);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    return this.cupones.validar(body as ValidarCuponDto, sub);
  }

  @Post(':cuponId/desactivar')
  @HttpCode(200)
  async desactivar(@Req() req: RequestAutenticado, @Param('cuponId') cuponId: string): Promise<CuponDto> {
    const { sub, rol } = req.usuario;
    if (rol !== 'COMERCIO' && rol !== 'ADMIN') throw new ForbiddenException('Solo un comercio o un administrador desactiva cupones');
    if (!UUID.test(cuponId)) throw new ValidacionFallida([{ campo: 'cuponId', mensaje: 'debe ser un UUID' }]);
    const c = await this.cupones.desactivar(cuponId, rol === 'ADMIN' ? null : sub);
    // Uno ajeno responde igual que uno inexistente.
    if (!c) throw new NotFoundException(`No existe el cupón ${cuponId}`);
    return c;
  }
}
