// Fase 20: la lógica de calificar y dejar propina, sin pantallas (docs/adr/016-calificaciones-y-propinas.md).
import type { Pedido } from '../src/api';
import { crearApi } from '../src/api';
import { cuerpoCalificacion, IntentoDePropina, PLAZO_CALIFICAR_MS, PROPINAS_SUGERIDAS, puedeCalificar, textoPromedio } from '../src/calificar';

const ENTREGADO_EN = '2026-12-09T15:00:00.000Z';
const pedido = (cambios: Partial<Pedido> = {}): Pedido => ({
  id: 'p1',
  comercio_id: 'c1',
  estado: 'ENTREGADO',
  items: [],
  subtotal_centavos: 12000,
  costo_envio_centavos: 3000,
  total_centavos: 15000,
  moneda: 'NIO',
  motivo_cancelacion: null,
  vence_pago_en: ENTREGADO_EN,
  creado_en: ENTREGADO_EN,
  repartidor_id: 'r1',
  entregado_en: ENTREGADO_EN,
  calificacion: null,
  ...cambios,
});
const despues = (ms: number) => Date.parse(ENTREGADO_EN) + ms;

describe('calificar (Fase 20)', () => {
  it('se puede calificar un pedido entregado y sin calificar, hasta 7 días después', () => {
    expect(puedeCalificar(pedido(), despues(60_000))).toBe(true);
    expect(puedeCalificar(pedido(), despues(PLAZO_CALIFICAR_MS))).toBe(true);
    expect(puedeCalificar(pedido(), despues(PLAZO_CALIFICAR_MS + 1))).toBe(false);
  });

  it('no si ya está calificado, si no se entregó o si no se sabe cuándo se entregó', () => {
    expect(puedeCalificar(pedido({ calificacion: { comercio: 5, repartidor: 5, creada_en: ENTREGADO_EN } }), despues(1))).toBe(false);
    expect(puedeCalificar(pedido({ estado: 'EN_CAMINO', entregado_en: null }), despues(1))).toBe(false);
    expect(puedeCalificar(pedido({ entregado_en: null }), despues(1))).toBe(false);
    // Un pedido de antes de la Fase 20 (sin los campos nuevos) tampoco.
    const viejo = pedido();
    delete viejo.entregado_en;
    delete viejo.calificacion;
    expect(puedeCalificar(viejo, despues(1))).toBe(false);
  });

  it('arma el cuerpo: comentarios recortados, y los vacíos no viajan', () => {
    expect(cuerpoCalificacion({ comercio: 5, repartidor: 4, comentarioComercio: '  ¡Riquísimo!  ', comentarioRepartidor: '   ' })).toEqual({
      comercio: { estrellas: 5, comentario: '¡Riquísimo!' },
      repartidor: { estrellas: 4 },
    });
    expect(cuerpoCalificacion({ comercio: 3, repartidor: 2, comentarioComercio: 'x'.repeat(600) }).comercio.comentario).toHaveLength(500);
  });

  it('sin estrellas elegidas no hay cuerpo (el botón queda apagado)', () => {
    expect(() => cuerpoCalificacion({ comercio: 0, repartidor: 4 })).toThrow();
  });

  it('el promedio en palabras: una estrella, un decimal y cuántas calificaciones', () => {
    expect(textoPromedio({ promedio: 4.6, cantidad: 23 })).toBe('★ 4.6 (23)');
    expect(textoPromedio({ promedio: 5, cantidad: 1 })).toBe('★ 5.0 (1)');
    expect(textoPromedio(null)).toBe('Nuevo');
  });

  it('las propinas sugeridas están dentro de lo que acepta pagos (C$10 a C$1,000)', () => {
    expect(PROPINAS_SUGERIDAS.length).toBeGreaterThanOrEqual(3);
    for (const p of PROPINAS_SUGERIDAS) expect(p).toBeGreaterThanOrEqual(1000);
    for (const p of PROPINAS_SUGERIDAS) expect(p).toBeLessThanOrEqual(100000);
  });

  it('una clave de idempotencia por intento de propina: la misma al reintentar, otra si cambia el monto o la tarjeta', () => {
    const intento = new IntentoDePropina();
    const a = intento.clavePara(4000, 'tok_visa_aprobada');
    expect(intento.clavePara(4000, 'tok_visa_aprobada')).toBe(a);
    const b = intento.clavePara(6000, 'tok_visa_aprobada');
    expect(b).not.toBe(a);
    expect(intento.clavePara(6000, 'tok_mastercard_aprobada')).not.toBe(b);
    intento.terminado();
    expect(intento.clavePara(6000, 'tok_mastercard_aprobada')).not.toBe(b);
  });
});

describe('api de calificaciones y propinas (Fase 20)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const respuesta = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('califica con POST /pedidos/{id}/calificacion', async () => {
    const fetchFalso = vi.fn(async () => respuesta(201, { pedido_id: 'p1' }));
    vi.stubGlobal('fetch', fetchFalso);
    const cuerpo = { comercio: { estrellas: 5 }, repartidor: { estrellas: 4 } };

    await crearApi('t', 'http://gw.test/api').calificarPedido('p1', cuerpo);

    expect(fetchFalso).toHaveBeenCalledWith('http://gw.test/api/pedidos/p1/calificacion', expect.objectContaining({ method: 'POST', body: JSON.stringify(cuerpo) }));
  });

  it('deja la propina con POST /pagos/propinas y la Idempotency-Key', async () => {
    const fetchFalso = vi.fn(async () => respuesta(201, { id: 'x', estado: 'APROBADO', motivo_rechazo: null }));
    vi.stubGlobal('fetch', fetchFalso);

    const pago = await crearApi('t', 'http://gw.test/api').dejarPropina('p1', 4000, 'tok_visa_aprobada', 'clave-1');

    expect(pago.estado).toBe('APROBADO');
    expect(fetchFalso).toHaveBeenCalledWith(
      'http://gw.test/api/pagos/propinas',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ pedido_id: 'p1', monto_centavos: 4000, token_tarjeta: 'tok_visa_aprobada' }),
        headers: expect.objectContaining({ 'idempotency-key': 'clave-1' }),
      }),
    );
  });

  it('lee los promedios de los comercios (público)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { comercios: [{ comercio_id: 'c1', promedio: 4.5, cantidad: 2 }] })));
    expect(await crearApi('t', 'http://gw.test/api').calificacionesDeComercios()).toEqual([{ comercio_id: 'c1', promedio: 4.5, cantidad: 2 }]);
  });
});
