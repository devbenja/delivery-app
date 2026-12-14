// La lógica de "Mis pedidos" (Fase 13), sin pantalla: textos de la lista y "Volver a pedir".
import type { Pedido } from './api';
import { carritoVacio, type Carrito, type ProductoMenu } from './carrito';
import { formatearPrecio } from './pedido-flujo';

/**
 * "Volver a pedir": arma un carrito con lo del pedido viejo, pero con el menú de HOY.
 * Lo que ya no está o se agotó queda afuera; si hay menos stock, se pone lo que hay; el precio es el de hoy
 * (el catálogo rechaza un precio viejo con PRECIO_DISTINTO). Cada ajuste se explica en `avisos`.
 */
export function carritoParaRepetir(pedido: Pedido, menu: ProductoMenu[]): { carrito: Carrito; avisos: string[] } {
  const carrito: Carrito = carritoVacio(pedido.comercio_id);
  const avisos: string[] = [];
  for (const item of pedido.items) {
    const producto = menu.find((p) => p.id === item.producto_id);
    if (!producto) {
      avisos.push(`${item.nombre} ya no está en el menú.`);
      continue;
    }
    if (!producto.disponible || producto.stock <= 0) {
      avisos.push(`${producto.nombre} está agotado.`);
      continue;
    }
    const cantidad = Math.min(item.cantidad, producto.stock);
    if (cantidad < item.cantidad) avisos.push(`De ${producto.nombre} solo quedan ${producto.stock}.`);
    if (producto.precio_centavos !== item.precio_unitario_centavos) {
      avisos.push(`${producto.nombre} cambió de precio: ${formatearPrecio(item.precio_unitario_centavos)} → ${formatearPrecio(producto.precio_centavos)}.`);
    }
    carrito.lineas.push({ producto, cantidad });
  }
  return { carrito, avisos };
}

/** "2× Nacatamal, 1× Tiste"; con más de tres ítems, los dos primeros "y N más". */
export function resumenDeItems(pedido: Pedido): string {
  const textos = pedido.items.map((i) => `${i.cantidad}× ${i.nombre}`);
  if (textos.length <= 3) return textos.join(', ');
  return `${textos.slice(0, 2).join(', ')} y ${textos.length - 2} más`;
}

export type Tono = 'exito' | 'marca' | 'aviso' | 'peligro' | 'neutro';

/** El estado de cada pedido en palabras del cliente. */
export function etiquetaEstado(pedido: Pedido): { texto: string; tono: Tono } {
  switch (pedido.estado) {
    case 'ENTREGADO':
      return { texto: 'Entregado', tono: 'exito' };
    case 'EN_CAMINO':
      return { texto: 'En camino', tono: 'marca' };
    case 'CONFIRMADO':
      return { texto: 'Esperando al comercio', tono: 'aviso' };
    case 'EN_PREPARACION':
      return { texto: 'En la cocina', tono: 'aviso' };
    case 'LISTO_PARA_RETIRO':
      return { texto: 'Listo para retirar', tono: 'aviso' };
    case 'CREADO':
      return { texto: 'Reservando', tono: 'neutro' };
    case 'PENDIENTE_PAGO':
      return { texto: 'Falta pagar', tono: 'aviso' };
    case 'CANCELADO':
      return pedido.motivo_cancelacion === 'RECHAZADO_POR_COMERCIO' ? { texto: 'Rechazado · reembolsado', tono: 'peligro' } : { texto: 'Cancelado', tono: 'neutro' };
  }
}

/** Suma una página a la lista, sin repetir pedidos (por si la misma página llega dos veces). */
export function juntarPaginas(actuales: Pedido[], nuevos: Pedido[]): Pedido[] {
  const vistos = new Set(actuales.map((p) => p.id));
  return [...actuales, ...nuevos.filter((p) => !vistos.has(p.id))];
}

/** Un pedido terminado ya no se sigue: solo se puede repetir o calificar. */
export const terminado = (p: Pedido) => p.estado === 'ENTREGADO' || p.estado === 'CANCELADO';

/** El pedido que se muestra arriba en el inicio: el más nuevo sin terminar (la lista viene del más nuevo al más viejo). */
export const pedidoEnCurso = (pedidos: Pedido[]): Pedido | null => pedidos.find((p) => !terminado(p)) ?? null;
