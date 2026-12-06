import { describe, expect, it } from 'vitest';
import { iconoProducto, iniciales, POCO_STOCK, resumenMenu, TONOS, tonoDe } from '../src/visual';

const producto = (nombre: string, stock: number) => ({ id: nombre, nombre, descripcion: null, precio_centavos: 1000, moneda: 'NIO', stock, disponible: stock > 0 });

describe('iconoProducto', () => {
  it('elige el emoji por palabras del nombre, sin importar mayúsculas ni tildes', () => {
    expect(iconoProducto('Pizza muzzarella')).toBe('🍕');
    expect(iconoProducto('NACATAMAL')).toBe('🫔');
    expect(iconoProducto('Vigorón')).toBe('🥗');
    expect(iconoProducto('Tiste')).toBe('🥤');
    expect(iconoProducto('Empanada de pollo')).toBe('🥟');
  });

  it('usa un plato genérico si no reconoce el nombre', () => {
    expect(iconoProducto('Especial de la casa')).toBe('🍽️');
  });
});

describe('tonoDe', () => {
  it('siempre da el mismo tono para el mismo texto, y uno de la paleta', () => {
    expect(tonoDe('Fritanga Doña Tina')).toBe(tonoDe('Fritanga Doña Tina'));
    expect(TONOS).toContain(tonoDe('cualquier cosa'));
  });

  it('reparte textos distintos entre varios tonos', () => {
    const usados = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(tonoDe));
    expect(usados.size).toBeGreaterThan(2);
  });
});

describe('iniciales', () => {
  it('toma la primera letra de las dos primeras palabras', () => {
    expect(iniciales('Fritanga Doña Tina')).toBe('FD');
    expect(iniciales('  quesillos  ')).toBe('Q');
    expect(iniciales('')).toBe('?');
  });
});

describe('resumenMenu', () => {
  it('cuenta productos, agotados, unidades y los que tienen poco stock', () => {
    const r = resumenMenu([producto('Pizza', 3), producto('Empanada', 0), producto('Tiste', 20), producto('Vigorón', POCO_STOCK)]);
    expect(r).toEqual({ productos: 4, agotados: 1, unidades: 3 + 20 + POCO_STOCK, pocoStock: 2 });
  });

  it('con el menú vacío, todo en cero', () => {
    expect(resumenMenu([])).toEqual({ productos: 0, agotados: 0, unidades: 0, pocoStock: 0 });
  });
});
