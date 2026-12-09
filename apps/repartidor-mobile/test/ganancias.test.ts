// Fase 20: lo que el repartidor ve de sí mismo: su promedio de estrellas y sus propinas.
import { crearApi } from '../src/api';
import { anchosDeBarras, cordobas, nombreDelDia, textoCalificacion, textoMovimiento, textoPropinas } from '../src/ganancias';

const BASE = 'http://gateway.test/api';
const respuesta = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('calificación y propinas del repartidor (Fase 20)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lee su calificación de GET /repartidores/me/calificacion', async () => {
    const fetchFalso = vi.fn(async () => respuesta(200, { promedio: 4.8, cantidad: 12 }));
    vi.stubGlobal('fetch', fetchFalso);
    expect(await crearApi('t', BASE).miCalificacion()).toEqual({ promedio: 4.8, cantidad: 12 });
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/repartidores/me/calificacion`, expect.objectContaining({ method: 'GET' }));
  });

  it('lee sus propinas de GET /pagos/propinas/recibidas', async () => {
    const cuerpo = { moneda: 'NIO', total_centavos: 7000, cantidad: 2, propinas: [] };
    const fetchFalso = vi.fn(async () => respuesta(200, cuerpo));
    vi.stubGlobal('fetch', fetchFalso);
    expect(await crearApi('t', BASE).misPropinas()).toEqual(cuerpo);
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/pagos/propinas/recibidas`, expect.objectContaining({ method: 'GET' }));
  });

  it('la calificación en palabras', () => {
    expect(textoCalificacion({ promedio: 4.8, cantidad: 12 })).toBe('★ 4.8 · 12 calificaciones');
    expect(textoCalificacion({ promedio: 5, cantidad: 1 })).toBe('★ 5.0 · 1 calificación');
    expect(textoCalificacion({ promedio: null, cantidad: 0 })).toBe('Todavía sin calificaciones');
  });

  it('las propinas en palabras, en córdobas', () => {
    expect(textoPropinas({ moneda: 'NIO', total_centavos: 7000, cantidad: 2, propinas: [] })).toMatch(/C\$\s?70\.00 en 2 propinas/);
    expect(textoPropinas({ moneda: 'NIO', total_centavos: 4000, cantidad: 1, propinas: [] })).toMatch(/en 1 propina$/);
    expect(textoPropinas({ moneda: 'NIO', total_centavos: 0, cantidad: 0, propinas: [] })).toBe('Todavía sin propinas');
  });
});

describe('ganancias del libro contable (Fase 21)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lee GET /ganancias/me con los días pedidos', async () => {
    const cuerpo = { moneda: 'NIO', zona_horaria: 'America/Managua', saldo_centavos: 0, hoy_centavos: 0, por_dia: [], movimientos: [] };
    const fetchFalso = vi.fn(async () => respuesta(200, cuerpo));
    vi.stubGlobal('fetch', fetchFalso);
    expect(await crearApi('t', BASE).misGanancias(7)).toEqual(cuerpo);
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/ganancias/me?dias=7`, expect.objectContaining({ method: 'GET' }));
  });

  it('cada día con su nombre: Hoy, Ayer y después la fecha corta', () => {
    expect(nombreDelDia('2026-12-09', '2026-12-09')).toBe('Hoy');
    expect(nombreDelDia('2026-12-08', '2026-12-09')).toBe('Ayer');
    expect(nombreDelDia('2026-12-07', '2026-12-09')).toMatch(/^lun\.? 7 dic/i);
  });

  it('el ancho de cada barra es relativo al mejor día (sin días negativos)', () => {
    const dias = [
      { dia: '2026-12-09', total_centavos: 5000, entregas: 2, propinas: 0 },
      { dia: '2026-12-08', total_centavos: 2500, entregas: 1, propinas: 0 },
      { dia: '2026-12-07', total_centavos: 0, entregas: 0, propinas: 0 },
      { dia: '2026-12-06', total_centavos: -2400, entregas: -1, propinas: 0 },
    ];
    expect(anchosDeBarras(dias)).toEqual([1, 0.5, 0, 0]);
    expect(anchosDeBarras([{ dia: '2026-12-09', total_centavos: 0, entregas: 0, propinas: 0 }])).toEqual([0]);
  });

  it('cada movimiento en palabras', () => {
    const base = { asiento_id: 'a', pedido_id: 'abcdef12-0000-0000-0000-000000000000', revierte_a: null, creado_en: '2026-12-09T15:00:00Z' };
    expect(textoMovimiento({ ...base, tipo: 'ENTREGA', monto_centavos: 2400 })).toBe('Entrega #abcdef12');
    expect(textoMovimiento({ ...base, tipo: 'PROPINA', monto_centavos: 4000 })).toBe('Propina #abcdef12');
    expect(textoMovimiento({ ...base, tipo: 'ENTREGA', monto_centavos: -2400, revierte_a: 'x' })).toBe('Corrección de la entrega #abcdef12');
  });

  it('los montos en córdobas, con signo cuando restan', () => {
    expect(cordobas(240000)).toMatch(/C\$\s?2,400\.00/);
    expect(cordobas(-2400)).toMatch(/^[-−]C\$\s?24\.00|^C\$\s?-24\.00/);
  });
});
