import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Producto } from '../generated/prisma/client';
import { LecturaCache, MenuCache } from '../cache/menu-cache';
import { FotosService, type FotoDto } from '../fotos/fotos.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActualizarProductoDto, CrearProductoDto, MenuDto, ProductoDto } from './productos.types';

export function aProductoDto(p: Producto, foto: FotoDto | null = null): ProductoDto {
  return {
    id: p.id,
    comercio_id: p.comercioId,
    nombre: p.nombre,
    descripcion: p.descripcion,
    precio_centavos: p.precioCentavos,
    moneda: p.moneda,
    stock: p.stock,
    disponible: p.stock > 0,
    foto,
    creado_en: p.creadoEn.toISOString(),
    actualizado_en: p.actualizadoEn.toISOString(),
  };
}

@Injectable()
export class ProductosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: MenuCache,
    private readonly fotos: FotosService,
  ) {}

  /**
   * Cache-Aside: primero la pizarra (Redis); si no está, el depósito (Postgres) y se llena la pizarra.
   * Devuelve también por qué camino salió, para el header X-Cache.
   */
  async menu(comercioId: string): Promise<{ menu: MenuDto; cache: LecturaCache['estado'] }> {
    const lectura = await this.cache.leer(comercioId);
    if (lectura.estado === 'HIT') return { menu: lectura.menu, cache: 'HIT' };

    const productos = await this.prisma.producto.findMany({ where: { comercioId }, orderBy: [{ nombre: 'asc' }, { id: 'asc' }] });
    const fotos = await this.fotos.deProductos(productos.map((p) => p.id));
    const menu: MenuDto = { comercio_id: comercioId, productos: productos.map((p) => aProductoDto(p, fotos.get(p.id) ?? null)) };

    if (lectura.estado === 'MISS') await this.cache.guardar(comercioId, menu);
    return { menu, cache: lectura.estado };
  }

  async crear(comercioId: string, dto: CrearProductoDto): Promise<ProductoDto> {
    const producto = await this.prisma.producto.create({
      data: {
        id: randomUUID(),
        comercioId,
        nombre: dto.nombre,
        descripcion: dto.descripcion ?? null,
        precioCentavos: dto.precio_centavos,
        moneda: dto.moneda,
        stock: dto.stock,
      },
    });
    // Primero se guarda en Postgres y recién después se borra la copia: nunca queda en Redis algo que no se guardó.
    await this.cache.invalidar(comercioId);
    return aProductoDto(producto);
  }

  /** Devuelve undefined si el producto no existe o es de otro comercio (no se distingue a propósito). */
  async actualizar(comercioId: string, productoId: string, dto: ActualizarProductoDto): Promise<ProductoDto | undefined> {
    // `where` con el dueño: un producto ajeno simplemente no coincide, en la misma sentencia.
    const { count } = await this.prisma.producto.updateMany({
      where: { id: productoId, comercioId },
      data: {
        nombre: dto.nombre,
        descripcion: dto.descripcion,
        precioCentavos: dto.precio_centavos,
        moneda: dto.moneda,
        stock: dto.stock,
      },
    });
    if (count === 0) return undefined;
    await this.cache.invalidar(comercioId);
    const producto = await this.prisma.producto.findUnique({ where: { id: productoId } });
    if (!producto) return undefined;
    const fotos = await this.fotos.deProductos([productoId]);
    return aProductoDto(producto, fotos.get(productoId) ?? null);
  }

  /** Devuelve false si el producto no existe o es de otro comercio. */
  async eliminar(comercioId: string, productoId: string): Promise<boolean> {
    const { count } = await this.prisma.producto.deleteMany({ where: { id: productoId, comercioId } });
    if (count === 0) return false;
    await this.cache.invalidar(comercioId);
    // Sus fotos ya no tienen dueño: se borran de la bodega (o quedan para el barrido si no responde).
    await this.fotos.retirarDeProducto(productoId);
    return true;
  }

  /** Un producto propio (con su foto). 404 si no existe o es de otro comercio. */
  async obtener(comercioId: string, productoId: string): Promise<ProductoDto> {
    const producto = await this.prisma.producto.findFirst({ where: { id: productoId, comercioId } });
    if (!producto) throw new NotFoundException(`No existe el producto ${productoId}`);
    const fotos = await this.fotos.deProductos([productoId]);
    return aProductoDto(producto, fotos.get(productoId) ?? null);
  }
}
