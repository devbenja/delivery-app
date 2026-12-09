import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { ProductosService } from '../productos/productos.service';
import type { ProductoDto } from '../productos/productos.types';
import { FotosService, type FotoDto, type Objetivo, type SubidaDto, type TipoFoto } from './fotos.service';

const UUID = { type: 'string', format: 'uuid' } as const;

/** Las fotos de productos y comercios (contracts/api/catalogo.openapi.yaml v0.4.0). */
@Controller()
export class FotosController {
  private readonly contrato = contratoApi('catalogo.openapi.yaml');

  constructor(
    private readonly fotos: FotosService,
    private readonly productos: ProductosService,
  ) {}

  @Get('comercios/fotos')
  async deComercios(): Promise<{ comercios: { comercio_id: string; foto: FotoDto }[] }> {
    return { comercios: await this.fotos.deComercios() };
  }

  @Post('productos/:productoId/foto/subida')
  @UseGuards(JwtAuthGuard)
  @HttpCode(201)
  pedirSubidaProducto(@Req() req: RequestAutenticado, @Param('productoId') productoId: string, @Body() body: unknown): Promise<SubidaDto> {
    return this.fotos.pedirSubida(this.deProducto(req, productoId), this.pedido(body));
  }

  @Put('productos/:productoId/foto')
  @UseGuards(JwtAuthGuard)
  async confirmarProducto(@Req() req: RequestAutenticado, @Param('productoId') productoId: string, @Body() body: unknown): Promise<ProductoDto> {
    const objetivo = this.deProducto(req, productoId);
    await this.fotos.confirmar(objetivo, this.subidaId(body));
    return this.productos.obtener(objetivo.comercioId, productoId);
  }

  @Delete('productos/:productoId/foto')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  async quitarProducto(@Req() req: RequestAutenticado, @Param('productoId') productoId: string): Promise<void> {
    await this.fotos.quitar(this.deProducto(req, productoId));
  }

  @Post('comercios/me/foto/subida')
  @UseGuards(JwtAuthGuard)
  @HttpCode(201)
  pedirSubidaComercio(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<SubidaDto> {
    return this.fotos.pedirSubida(this.deComercio(req), this.pedido(body));
  }

  @Put('comercios/me/foto')
  @UseGuards(JwtAuthGuard)
  async confirmarComercio(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<{ comercio_id: string; foto: FotoDto }> {
    const objetivo = this.deComercio(req);
    return { comercio_id: objetivo.comercioId, foto: await this.fotos.confirmar(objetivo, this.subidaId(body)) };
  }

  @Delete('comercios/me/foto')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  async quitarComercio(@Req() req: RequestAutenticado): Promise<void> {
    await this.fotos.quitar(this.deComercio(req));
  }

  // ───────────── validación y dueño ─────────────

  /** Solo un comercio sube fotos, y siempre de lo suyo: el dueño es el `sub` del token. */
  private deComercio(req: RequestAutenticado): Objetivo {
    if (req.usuario.rol !== 'COMERCIO') throw new ForbiddenException('Solo un comercio puede administrar sus fotos');
    return { tipo: 'comercio', comercioId: req.usuario.sub };
  }

  private deProducto(req: RequestAutenticado, productoId: string): Objetivo {
    const { comercioId } = this.deComercio(req);
    const validacion = this.contrato.validarValor(UUID, productoId, 'productoId');
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
    return { tipo: 'producto', comercioId, productoId };
  }

  private pedido(body: unknown) {
    const validacion = this.contrato.validar('PedirSubidaRequest', body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
    return body as { tipo: TipoFoto; bytes_grande: number; bytes_miniatura: number };
  }

  private subidaId(body: unknown): string {
    const validacion = this.contrato.validar('ConfirmarFotoRequest', body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
    return (body as { subida_id: string }).subida_id;
  }
}
