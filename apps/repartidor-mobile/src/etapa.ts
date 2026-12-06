// Qué le toca hacer al repartidor con su pedido. Lo decide despacho (contracts/api/despacho.openapi.yaml v0.2.0):
// la app no lleva la cuenta por su lado, solo muestra el paso que el servidor dice.
import type { Asignacion, Punto } from './api';

export type ClaveEtapa = 'esperando_cocina' | 'retirar' | 'entregar';

export interface Etapa {
  clave: ClaveEtapa;
  insignia: 'Rumbo al comercio' | 'Rumbo a la entrega';
  /** El botón de la tarjeta; `null` si todavía no hay nada que marcar. */
  accion: { tipo: 'retirado' | 'entregado'; texto: string } | null;
  aviso: string | null;
}

export function etapaDe(a: Asignacion): Etapa {
  if (a.estado === 'EN_CAMINO') {
    return { clave: 'entregar', insignia: 'Rumbo a la entrega', accion: { tipo: 'entregado', texto: 'Marcar entregado' }, aviso: null };
  }
  if (!a.listo_para_retirar) {
    return {
      clave: 'esperando_cocina',
      insignia: 'Rumbo al comercio',
      accion: null,
      aviso: 'Esperando que el comercio lo termine. Cuando lo marque listo, vas a poder retirarlo.',
    };
  }
  return { clave: 'retirar', insignia: 'Rumbo al comercio', accion: { tipo: 'retirado', texto: 'Marcar retirado' }, aviso: null };
}

/** Hacia dónde va la moto simulada: al comercio hasta retirarlo, después a la entrega. Sin ubicación del comercio, espera. */
export function destinoDe(a: Asignacion): Punto | null {
  if (a.estado === 'EN_CAMINO') return a.entrega;
  return a.retiro;
}
