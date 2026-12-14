import { describe, expect, it } from 'vitest';
import type { Comercio, Pedido } from '../src/api';
import { pedidoEnCurso } from '../src/mis-pedidos';
import { atras, pestanaDe } from '../src/navegacion';

const comercio = { id: 'c1', nombre: 'La Brasa' } as Comercio;

describe('atras (la flecha de la app y el botón de Android)', () => {
  it('desde el inicio no hay a dónde volver: Android cierra la app', () => {
    expect(atras({ tipo: 'inicio' })).toBeNull();
  });

  it('las otras pestañas y el menú vuelven al inicio', () => {
    expect(atras({ tipo: 'mis-pedidos' })).toEqual({ tipo: 'inicio' });
    expect(atras({ tipo: 'cuenta' })).toEqual({ tipo: 'inicio' });
    expect(atras({ tipo: 'menu', comercio })).toEqual({ tipo: 'inicio' });
  });

  it('los avisos vuelven a la cuenta, que es desde donde se abren', () => {
    expect(atras({ tipo: 'avisos' })).toEqual({ tipo: 'cuenta' });
  });

  it('las direcciones vuelven a donde se abrieron: el inicio o la cuenta', () => {
    expect(atras({ tipo: 'direcciones' })).toEqual({ tipo: 'inicio' });
    expect(atras({ tipo: 'direcciones', desde: 'cuenta' })).toEqual({ tipo: 'cuenta' });
    expect(pestanaDe({ tipo: 'direcciones' })).toBeNull();
  });

  it('un pedido vuelve a "Mis pedidos" si se abrió desde ahí; si no, al inicio', () => {
    expect(atras({ tipo: 'pedido', pedidoId: 'p1', desde: 'mis-pedidos' })).toEqual({ tipo: 'mis-pedidos' });
    expect(atras({ tipo: 'seguimiento', pedidoId: 'p1', desde: 'mis-pedidos' })).toEqual({ tipo: 'mis-pedidos' });
    expect(atras({ tipo: 'menu', comercio, desde: 'mis-pedidos' })).toEqual({ tipo: 'mis-pedidos' });
    expect(atras({ tipo: 'seguimiento', pedidoId: 'p1' })).toEqual({ tipo: 'inicio' });
  });
});

describe('pestanaDe', () => {
  it('solo las pantallas principales muestran la barra de pestañas', () => {
    expect(pestanaDe({ tipo: 'inicio' })).toBe('inicio');
    expect(pestanaDe({ tipo: 'mis-pedidos' })).toBe('mis-pedidos');
    expect(pestanaDe({ tipo: 'cuenta' })).toBe('cuenta');
    expect(pestanaDe({ tipo: 'menu', comercio })).toBeNull();
    expect(pestanaDe({ tipo: 'seguimiento', pedidoId: 'p1' })).toBeNull();
  });
});

describe('pedidoEnCurso', () => {
  const p = (id: string, estado: Pedido['estado']) => ({ id, estado }) as Pedido;

  it('es el más nuevo que no terminó (la lista viene del más nuevo al más viejo)', () => {
    expect(pedidoEnCurso([p('a', 'ENTREGADO'), p('b', 'EN_CAMINO'), p('c', 'EN_PREPARACION')])?.id).toBe('b');
  });

  it('no hay ninguno si todos terminaron', () => {
    expect(pedidoEnCurso([p('a', 'ENTREGADO'), p('b', 'CANCELADO')])).toBeNull();
    expect(pedidoEnCurso([])).toBeNull();
  });
});
