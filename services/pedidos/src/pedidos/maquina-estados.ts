// La máquina de estados del pedido (contracts/api/pedidos.openapi.yaml v0.4.0).
//
// Analogía: un semáforo. De verde se pasa a amarillo y de amarillo a rojo; nunca de verde a rojo de golpe
// ni de rojo a amarillo. Esta tabla es la única fuente de verdad de qué paso está permitido: el servicio
// la consulta antes de cada cambio, venga de una solicitud HTTP o de un evento.
import type { EstadoPedido } from '../generated/prisma/client';

export const TRANSICIONES: Readonly<Record<EstadoPedido, readonly EstadoPedido[]>> = {
  CREADO: ['PENDIENTE_PAGO', 'CANCELADO'],
  PENDIENTE_PAGO: ['CONFIRMADO', 'CANCELADO'],
  CONFIRMADO: ['EN_PREPARACION', 'CANCELADO'],
  EN_PREPARACION: ['LISTO_PARA_RETIRO'],
  LISTO_PARA_RETIRO: ['EN_CAMINO'],
  EN_CAMINO: ['ENTREGADO'],
  ENTREGADO: [],
  CANCELADO: [],
};

export const ESTADOS = Object.keys(TRANSICIONES) as EstadoPedido[];

/** Los que ya no cambian nunca más. */
export const ESTADOS_FINALES = ESTADOS.filter((e) => TRANSICIONES[e].length === 0);

export function puedePasar(desde: EstadoPedido, a: EstadoPedido): boolean {
  return TRANSICIONES[desde].includes(a);
}

/** Desde qué estados se puede llegar a `a`: es el `WHERE estado IN (...)` de cada cambio condicional. */
export function origenesDe(a: EstadoPedido): EstadoPedido[] {
  return ESTADOS.filter((desde) => puedePasar(desde, a));
}

/** Los estados que vienen antes de `estado` en el camino feliz (sirve para saber si un evento llegó antes de tiempo). */
export function anterioresA(estado: EstadoPedido): EstadoPedido[] {
  const anteriores = new Set<EstadoPedido>();
  const pendientes = origenesDe(estado);
  while (pendientes.length) {
    const e = pendientes.pop()!;
    if (anteriores.has(e)) continue;
    anteriores.add(e);
    pendientes.push(...origenesDe(e));
  }
  return [...anteriores];
}
