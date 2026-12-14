// Dónde está el cliente y a dónde vuelve con "atrás" (la flecha de la app y el botón de Android). Sin pantalla.
import type { Comercio, Pedido } from './api';

export type ClavePestana = 'inicio' | 'mis-pedidos' | 'cuenta';

/** `desde`: si se abrió desde "Mis pedidos", "atrás" vuelve ahí y no al inicio. */
type Desde = { desde?: 'mis-pedidos' };

/**
 * Las tres pestañas, los avisos, la libreta de direcciones, el menú de un comercio (quizás repitiendo un pedido), un pedido mientras corre la
 * saga, o el mapa.
 */
export type Vista =
  | { tipo: ClavePestana }
  | { tipo: 'avisos' }
  | { tipo: 'direcciones'; desde?: 'cuenta' }
  | ({ tipo: 'menu'; comercio: Comercio; repetir?: Pedido; destacado?: string } & Desde)
  | ({ tipo: 'pedido'; pedidoId: string } & Desde)
  | ({ tipo: 'seguimiento'; pedidoId: string } & Desde);

/** La pestaña activa, o `null` si la pantalla ocupa todo (no se muestra la barra). */
export function pestanaDe(v: Vista): ClavePestana | null {
  return v.tipo === 'inicio' || v.tipo === 'mis-pedidos' || v.tipo === 'cuenta' ? v.tipo : null;
}

export function atras(v: Vista): Vista | null {
  if (v.tipo === 'inicio') return null;
  if (v.tipo === 'avisos') return { tipo: 'cuenta' };
  return { tipo: ('desde' in v && v.desde) || 'inicio' };
}
