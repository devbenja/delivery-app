import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { ProductosService } from './productos.service';
import { ActualizarProductoDto, CrearProductoDto, MenuDto, ProductoDto } from './productos.types';

const UUID = { type: 'string', format: 'uuid' } as const;

/** Reglas de "quién puede qué" en contracts/api/catalogo.openapi.yaml (v0.1.0). */
@Controller()
export class ProductosController {
  private readonly contrato = contratoApi('catalogo.openapi.yaml');

  constructor(private readonly productos: ProductosService) {}

  @Get('comercios/:comercioId/productos')
  async menu(@Param('comercioId') comercioId: string, @Res({ passthrough: true }) res: Response): Promise<MenuDto> {
    this.validarId(comercioId, 'comercioId');
    const { menu, cache } = await this.productos.menu(comercioId);
    res.setHeader('X-Cache', cache);
    return menu;
  }

  @Post('productos')
  @UseGuards(JwtAuthGuard)
  @HttpCode(201)
  async crear(@Req() req: RequestAutenticado, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ProductoDto> {
    const comercioId = this.comercioDe(req);
    this.validarCuerpo('CrearProductoRequest', body);

    const producto = await this.productos.crear(comercioId, body as CrearProductoDto);
    res.location(`/productos/${producto.id}`);
    return producto;
  }

  @Patch('productos/:productoId')
  @UseGuards(JwtAuthGuard)
  async actualizar(@Req() req: RequestAutenticado, @Param('productoId') productoId: string, @Body() body: unknown): Promise<ProductoDto> {
    const comercioId = this.comercioDe(req);
    this.validarId(productoId, 'productoId');
    this.validarCuerpo('ActualizarProductoRequest', body);

    const producto = await this.productos.actualizar(comercioId, productoId, body as ActualizarProductoDto);
    if (!producto) throw new NotFoundException(`No existe el producto ${productoId}`);
    return producto;
  }

  @Delete('productos/:productoId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  async eliminar(@Req() req: RequestAutenticado, @Param('productoId') productoId: string): Promise<void> {
    const comercioId = this.comercioDe(req);
    this.validarId(productoId, 'productoId');

    if (!(await this.productos.eliminar(comercioId, productoId))) throw new NotFoundException(`No existe el producto ${productoId}`);
  }

  /** Solo un comercio administra productos, y siempre los suyos: el dueño es el `sub` del token. */
  private comercioDe(req: RequestAutenticado): string {
    if (req.usuario.rol !== 'COMERCIO') throw new ForbiddenException('Solo un comercio puede administrar productos');
    return req.usuario.sub;
  }

  private validarId(valor: string, campo: string) {
    const validacion = this.contrato.validarValor(UUID, valor, campo);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
  }

  private validarCuerpo(esquema: string, body: unknown) {
    const validacion = this.contrato.validar(esquema, body);
    if (!validacion.ok) throw new ValidacionFallida(validacion.errores);
  }
}
