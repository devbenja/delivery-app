import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Producto } from '../generated/prisma/client';
import { LecturaCache, MenuCache } from '../cache/menu-cache';
import { PrismaService } from '../prisma/prisma.service';
import { ActualizarProductoDto, CrearProductoDto, MenuDto, ProductoDto } from './productos.types';

function aProductoDto(p: Producto): ProductoDto {
  return {
    id: p.id,
    comercio_id: p.comercioId,
    nombre: p.nombre,
    descripcion: p.descripcion,
    precio_centavos: p.precioCentavos,
    moneda: p.moneda,
    stock: p.stock,
    disponible: p.stock > 0,
    creado_en: p.creadoEn.toISOString(),
    actualizado_en: p.actualizadoEn.toISOString(),
  };
}

@Injectable()
export class ProductosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: MenuCache,
  ) {}

  /**
   * Cache-Aside: primero la pizarra (Redis); si no está, el depósito (Postgres) y se llena la pizarra.
   * Devuelve también por qué camino salió, para el header X-Cache.
   */
  async menu(comercioId: string): Promise<{ menu: MenuDto; cache: LecturaCache['estado'] }> {
    const lectura = await this.cache.leer(comercioId);
    if (lectura.estado === 'HIT') return { menu: lectura.menu, cache: 'HIT' };

    const productos = await this.prisma.producto.findMany({ where: { comercioId }, orderBy: [{ nombre: 'asc' }, { id: 'asc' }] });
    const menu: MenuDto = { comercio_id: comercioId, productos: productos.map(aProductoDto) };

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
    return producto ? aProductoDto(producto) : undefined;
  }

  /** Devuelve false si el producto no existe o es de otro comercio. */
  async eliminar(comercioId: string, productoId: string): Promise<boolean> {
    const { count } = await this.prisma.producto.deleteMany({ where: { id: productoId, comercioId } });
    if (count === 0) return false;
    await this.cache.invalidar(comercioId);
    return true;
  }
}
