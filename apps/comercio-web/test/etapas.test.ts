// La lógica del tablero de pedidos, sin pantalla: en qué columna va cada estado y cuánto hace que llegó.
import { agruparPorEtapa, ETAPAS, haceCuanto } from '../src/etapas';

describe('etapas del tablero', () => {
  it('son las cuatro etapas en curso del contrato, en el orden del semáforo', () => {
    expect(ETAPAS.map((e) => e.estado)).toEqual(['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO']);
  });

  it('agrupa por estado y deja afuera lo que no está en curso', () => {
    const grupos = agruparPorEtapa([
      { id: 'a', estado: 'CONFIRMADO' },
      { id: 'b', estado: 'EN_CAMINO' },
      { id: 'c', estado: 'CONFIRMADO' },
      { id: 'd', estado: 'ENTREGADO' },
    ]);

    expect(grupos.CONFIRMADO.map((p) => p.id)).toEqual(['a', 'c']);
    expect(grupos.EN_PREPARACION).toEqual([]);
    expect(grupos.EN_CAMINO.map((p) => p.id)).toEqual(['b']);
    expect(Object.keys(grupos)).not.toContain('ENTREGADO');
  });

  it('haceCuanto: recién, minutos y horas', () => {
    const ahora = Date.parse('2026-12-06T15:00:00Z');
    expect(haceCuanto('2026-12-06T14:59:30Z', ahora)).toBe('recién');
    expect(haceCuanto('2026-12-06T14:53:00Z', ahora)).toBe('hace 7 min');
    expect(haceCuanto('2026-12-06T13:45:00Z', ahora)).toBe('hace 1 h 15 min');
    expect(haceCuanto('2026-12-06T13:00:00Z', ahora)).toBe('hace 2 h');
  });
});
