import { describe, expect, it } from 'vitest';
import { enlaceDeRuta } from '../src/ruta';

describe('enlaceDeRuta', () => {
  it('abre la app de mapas con la ruta hasta el punto', () => {
    const url = new URL(enlaceDeRuta({ lat: 12.1364, lng: -86.2514 }));
    expect(url.protocol).toBe('https:');
    expect(url.searchParams.get('destination')).toBe('12.1364,-86.2514');
    expect(url.searchParams.get('api')).toBe('1');
  });
});
