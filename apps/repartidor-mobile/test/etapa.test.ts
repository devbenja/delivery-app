// Qué le toca hacer al repartidor con su pedido, según despacho (contracts/api/despacho.openapi.yaml v0.2.0).
import type { Asignacion } from '../src/api';
import { destinoDe, etapaDe } from '../src/etapa';

const base: Asignacion = {
  pedido_id: '1e339b9c-105e-406d-a03c-a1403bb0dcbe',
  estado: 'ASIGNADO',
  listo_para_retirar: false,
  retiro: { lat: 12.13, lng: -86.25 },
  entrega: { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.256 },
};

describe('etapaDe', () => {
  it('asignado y la cocina no terminó: va al comercio, pero todavía no puede retirarlo', () => {
    const e = etapaDe(base);
    expect(e.clave).toBe('esperando_cocina');
    expect(e.insignia).toBe('Rumbo al comercio');
    expect(e.accion).toBeNull();
    expect(e.aviso).toMatch(/Esperando que el comercio lo termine/);
  });

  it('asignado y listo: puede marcarlo retirado', () => {
    const e = etapaDe({ ...base, listo_para_retirar: true });
    expect(e.clave).toBe('retirar');
    expect(e.accion).toEqual({ tipo: 'retirado', texto: 'Marcar retirado' });
    expect(e.aviso).toBeNull();
  });

  it('en camino: va a la entrega y puede marcarlo entregado', () => {
    const e = etapaDe({ ...base, estado: 'EN_CAMINO', listo_para_retirar: true });
    expect(e.clave).toBe('entregar');
    expect(e.insignia).toBe('Rumbo a la entrega');
    expect(e.accion).toEqual({ tipo: 'entregado', texto: 'Marcar entregado' });
  });
});

describe('destinoDe (la moto simulada)', () => {
  it('antes de retirar va al comercio; después, a la entrega', () => {
    expect(destinoDe(base)).toEqual(base.retiro);
    expect(destinoDe({ ...base, estado: 'EN_CAMINO' })).toEqual(base.entrega);
  });

  it('sin ubicación del comercio, espera donde está hasta retirarlo', () => {
    expect(destinoDe({ ...base, retiro: null })).toBeNull();
  });
});
