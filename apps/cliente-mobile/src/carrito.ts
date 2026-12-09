// El carrito del cliente: lógica pura e inmutable (cada operación devuelve un carrito nuevo).
// Los precios salen del menú; igual el catálogo los vuelve a verificar al reservar el stock (saga).

import type { Foto } from './fotos';

export interface ProductoMenu {
  id: string;
  nombre: string;
  precio_centavos: number;
  moneda: string;
  stock: number;
  disponible: boolean;
  /** (Fase 18) La foto, o null si no tiene: se muestra el ícono. */
  foto?: Foto | null;
}

export interface Linea {
  producto: ProductoMenu;
  cantidad: number;
}

export interface Carrito {
  comercioId: string;
  lineas: Linea[];
}

/** Máximo por producto según el contrato (ItemPedido.cantidad ≤ 99). */
const MAXIMO_POR_PRODUCTO = 99;

export const carritoVacio = (comercioId: string): Carrito => ({ comercioId, lineas: [] });

export const cantidadDe = (c: Carrito, productoId: string): number => c.lineas.find((l) => l.producto.id === productoId)?.cantidad ?? 0;

export const unidades = (c: Carrito): number => c.lineas.reduce((s, l) => s + l.cantidad, 0);

export const totalCentavos = (c: Carrito): number => c.lineas.reduce((s, l) => s + l.cantidad * l.producto.precio_centavos, 0);

export function agregar(c: Carrito, producto: ProductoMenu): Carrito {
  const actual = cantidadDe(c, producto.id);
  if (!producto.disponible || actual >= Math.min(producto.stock, MAXIMO_POR_PRODUCTO)) return c;
  if (actual === 0) return { ...c, lineas: [...c.lineas, { producto, cantidad: 1 }] };
  return { ...c, lineas: c.lineas.map((l) => (l.producto.id === producto.id ? { ...l, cantidad: l.cantidad + 1 } : l)) };
}

export function quitar(c: Carrito, productoId: string): Carrito {
  const actual = cantidadDe(c, productoId);
  if (actual === 0) return c;
  if (actual === 1) return { ...c, lineas: c.lineas.filter((l) => l.producto.id !== productoId) };
  return { ...c, lineas: c.lineas.map((l) => (l.producto.id === productoId ? { ...l, cantidad: l.cantidad - 1 } : l)) };
}

/** Los items como los pide POST /api/pedidos (ItemPedido). */
export const itemsDelPedido = (c: Carrito) =>
  c.lineas.map((l) => ({ producto_id: l.producto.id, nombre: l.producto.nombre, cantidad: l.cantidad, precio_unitario_centavos: l.producto.precio_centavos }));
