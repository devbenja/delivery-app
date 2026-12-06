import { describe, expect, it } from 'vitest';
import { conPosicion, momentoDelPedido } from '../src/seguimiento-estado';
import type { PosicionEnVivo, SeguimientoInicial } from '../src/seguimiento-socket';

const PEDIDO = '1e339b9c-105e-406d-a03c-a1403bb0dcbe';
const MATEO = '73ddc9e0-6b9d-41e5-8c1f-c7b6d7169670';

const foto = (estado: SeguimientoInicial['estado'], extra: Partial<SeguimientoInicial> = {}): SeguimientoInicial => ({
  pedido_id: PEDIDO,
  estado,
  repartidor: null,
  entrega: { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.256 },
  eta: null,
  ...extra,
});

const posicion: PosicionEnVivo = { pedido_id: PEDIDO, repartidor_id: MATEO, lat: 12.1281, lng: -86.2653, actualizado_en: '2026-12-06T03:06:57.075Z' };

describe('conPosicion: aplicar una posición en vivo a la foto del pedido', () => {
  it('sin foto todavía, no inventa nada', () => {
    expect(conPosicion(null, posicion)).toBeNull();
  });

  it('BUSCANDO_REPARTIDOR + posición → ASIGNADO al instante (solo el repartidor asignado manda posiciones)', () => {
    const nueva = conPosicion(foto('BUSCANDO_REPARTIDOR'), posicion);

    expect(nueva?.estado).toBe('ASIGNADO');
    expect(nueva?.repartidor).toEqual({ repartidor_id: MATEO, lat: 12.1281, lng: -86.2653, actualizado_en: posicion.actualizado_en });
  });

  it('ASIGNADO: mueve la moto y conserva la ETA', () => {
    const eta = { distancia_m: 1200, duracion_s: 240, fuente: 'ESTIMADA' as const };
    const nueva = conPosicion(foto('ASIGNADO', { eta }), posicion);

    expect(nueva).toMatchObject({ estado: 'ASIGNADO', eta, repartidor: { lat: 12.1281, lng: -86.2653 } });
  });

  it('ENTREGADO no vuelve atrás por una posición atrasada', () => {
    expect(conPosicion(foto('ENTREGADO'), posicion)?.estado).toBe('ENTREGADO');
  });
});

describe('conPosicion con los estados de la Fase 11', () => {
  it('EN_CAMINO sigue EN_CAMINO y mueve la moto', () => {
    expect(conPosicion(foto('EN_CAMINO'), posicion)).toMatchObject({ estado: 'EN_CAMINO', repartidor: { lat: 12.1281 } });
  });

  it('CANCELADO no revive por una posición atrasada', () => {
    expect(conPosicion(foto('CANCELADO'), posicion)?.estado).toBe('CANCELADO');
  });
});

describe('momentoDelPedido: qué le contamos al cliente, juntando el estado del pedido y el de despacho', () => {
  it('mientras el comercio no lo acepta, está "esperando al comercio"', () => {
    expect(momentoDelPedido('BUSCANDO_REPARTIDOR', 'CONFIRMADO').clave).toBe('esperando_comercio');
  });

  it('en cocina y listo, con o sin repartidor', () => {
    const cocina = momentoDelPedido('BUSCANDO_REPARTIDOR', 'EN_PREPARACION');
    expect(cocina.clave).toBe('cocinando');
    expect(cocina.detalle).toMatch(/buscando/i);
    expect(momentoDelPedido('ASIGNADO', 'EN_PREPARACION').detalle).toMatch(/repartidor/i);
    expect(momentoDelPedido('ASIGNADO', 'LISTO_PARA_RETIRO').clave).toBe('listo');
  });

  it('en camino y entregado, aunque uno de los dos servicios se entere un poco después', () => {
    expect(momentoDelPedido('EN_CAMINO', 'LISTO_PARA_RETIRO').clave).toBe('en_camino');
    expect(momentoDelPedido('ASIGNADO', 'EN_CAMINO').clave).toBe('en_camino');
    expect(momentoDelPedido('ENTREGADO', 'EN_CAMINO').clave).toBe('entregado');
    expect(momentoDelPedido('EN_CAMINO', 'ENTREGADO').clave).toBe('entregado');
  });

  it('cancelado gana siempre', () => {
    expect(momentoDelPedido('ASIGNADO', 'CANCELADO').clave).toBe('cancelado');
    expect(momentoDelPedido('CANCELADO', 'CONFIRMADO').clave).toBe('cancelado');
  });

  it('sin el estado del pedido todavía, se arregla con lo de despacho', () => {
    expect(momentoDelPedido('BUSCANDO_REPARTIDOR', null).clave).toBe('esperando_comercio');
    expect(momentoDelPedido('ASIGNADO', null).clave).toBe('cocinando');
  });

  it('la ETA solo tiene sentido con la moto andando hacia el cliente o hacia el comercio', () => {
    expect(momentoDelPedido('EN_CAMINO', 'EN_CAMINO').conEta).toBe(true);
    expect(momentoDelPedido('ASIGNADO', 'LISTO_PARA_RETIRO').conEta).toBe(true);
    expect(momentoDelPedido('BUSCANDO_REPARTIDOR', 'EN_PREPARACION').conEta).toBe(false);
    expect(momentoDelPedido('ENTREGADO', 'ENTREGADO').conEta).toBe(false);
  });
});
