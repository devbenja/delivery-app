import { describe, expect, it } from 'vitest';
import { iconoComercio, iconoProducto, iniciales, TONOS, tonoDe } from '../src/visual';

describe('iconoProducto', () => {
  it('elige el emoji por palabras del nombre, sin importar mayúsculas ni tildes', () => {
    expect(iconoProducto('Pizza muzzarella')).toBe('🍕');
    expect(iconoProducto('NACATAMAL')).toBe('🫔');
    expect(iconoProducto('Vigorón')).toBe('🥗');
    expect(iconoProducto('Tiste')).toBe('🥤');
    expect(iconoProducto('Empanadas de pollo')).toBe('🥟');
  });

  it('usa un plato genérico si no reconoce el nombre', () => {
    expect(iconoProducto('Especial de la casa')).toBe('🍽️');
  });
});

describe('iconoComercio', () => {
  it('usa el mismo diccionario que los productos y, si no reconoce el nombre, una tienda', () => {
    expect(iconoComercio('Pizzería Don Benja')).toBe('🍕');
    expect(iconoComercio('Fritanga Doña Tina')).toBe('🥩');
    expect(iconoComercio('Donde Juan')).toBe('🏪');
  });
});

describe('tonoDe', () => {
  it('siempre da el mismo tono para el mismo texto, y uno de la paleta', () => {
    expect(tonoDe('Fritanga Doña Tina')).toBe(tonoDe('Fritanga Doña Tina'));
    expect(TONOS).toContain(tonoDe('cualquier cosa'));
  });

  it('reparte textos distintos entre varios tonos', () => {
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(tonoDe)).size).toBeGreaterThan(2);
  });
});

describe('iniciales', () => {
  it('toma la primera letra de las dos primeras palabras', () => {
    expect(iniciales('Ana López')).toBe('AL');
    expect(iniciales('  mateo ')).toBe('M');
    expect(iniciales('')).toBe('?');
  });
});
