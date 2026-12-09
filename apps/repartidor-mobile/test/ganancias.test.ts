// Fase 20: lo que el repartidor ve de sí mismo: su promedio de estrellas y sus propinas.
import { crearApi } from '../src/api';
import { textoCalificacion, textoPropinas } from '../src/ganancias';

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
