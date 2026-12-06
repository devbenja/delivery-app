import { describe, expect, it } from 'vitest';
import { conPosicion } from '../src/seguimiento-estado';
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
