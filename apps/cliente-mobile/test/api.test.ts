import { crearApi, ErrorApi, SesionVencida, urlSeguimiento } from '../src/api';

const BASE = 'http://gateway.test/api';

function respuesta(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('api del cliente', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('seguimiento hace GET con el token y devuelve la foto del pedido', async () => {
    const foto = { pedido_id: 'p', estado: 'BUSCANDO_REPARTIDOR', repartidor: null, entrega: { calle: 'x', lat: 0, lng: 0 }, eta: null };
    const fetchFalso = vi.fn(async () => respuesta(200, foto));
    vi.stubGlobal('fetch', fetchFalso);

    expect(await crearApi('t', BASE).seguimiento('p')).toEqual(foto);
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/pedidos/p/seguimiento`, expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer t' }) }));
  });

  it('misPedidos pide GET /pedidos con límite y, para la página siguiente, el cursor tal cual', async () => {
    const pagina = { pedidos: [], siguiente_cursor: null };
    const fetchFalso = vi.fn(async () => respuesta(200, pagina));
    vi.stubGlobal('fetch', fetchFalso);
    const api = crearApi('t', BASE);

    expect(await api.misPedidos()).toEqual(pagina);
    await api.misPedidos('eyJjIjoiMjAyNiJ9+/=');

    expect(fetchFalso).toHaveBeenNthCalledWith(1, `${BASE}/pedidos?limite=10`, expect.anything());
    expect(fetchFalso).toHaveBeenNthCalledWith(2, `${BASE}/pedidos?limite=10&cursor=eyJjIjoiMjAyNiJ9%2B%2F%3D`, expect.anything());
  });

  it('401 → SesionVencida; 404 → ErrorApi con status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401)));
    await expect(crearApi('t', BASE).seguimiento('p')).rejects.toBeInstanceOf(SesionVencida);

    vi.stubGlobal('fetch', vi.fn(async () => respuesta(404, { title: 'No encontrado', status: 404 })));
    await expect(crearApi('t', BASE).seguimiento('p')).rejects.toEqual(expect.objectContaining({ status: 404 }));
    await expect(crearApi('t', BASE).seguimiento('p')).rejects.toBeInstanceOf(ErrorApi);
  });

  it('la URL del WebSocket sale de la del API (http→ws, https→wss)', () => {
    expect(urlSeguimiento('http://localhost:3000/api')).toBe('ws://localhost:3000/api/seguimiento');
    expect(urlSeguimiento('https://api.ejemplo.com/api')).toBe('wss://api.ejemplo.com/api/seguimiento');
  });
});

describe('api del cliente: hacer un pedido (saga)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function capturar(status: number, body?: unknown) {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => respuesta(status, body));
    vi.stubGlobal('fetch', f);
    return f;
  }

  it('comercios y menú son GET públicos', async () => {
    let f = capturar(200, { comercios: [{ id: 'c', nombre: 'Fritanga' }] });
    expect(await crearApi('t', BASE).comercios()).toEqual([{ id: 'c', nombre: 'Fritanga' }]);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/comercios`);

    f = capturar(200, { comercio_id: 'c', productos: [] });
    expect(await crearApi('t', BASE).menu('c')).toEqual([]);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/comercios/c/productos`);
  });

  it('Fase 17: buscarProductos hace GET /productos/buscar con el texto codificado y devuelve la lista', async () => {
    const encontrado = { id: 'p', comercio_id: 'c', nombre: 'Vigorón', relevancia: 1 };
    const f = capturar(200, { q: 'vigorón & más', productos: [encontrado] });

    expect(await crearApi('t', BASE).buscarProductos('vigorón & más')).toEqual([encontrado]);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/productos/buscar?q=vigor%C3%B3n%20%26%20m%C3%A1s&limite=20`);
  });

  it('Fase 14: horarios es GET público; cotizarEnvio hace POST con comercio y destino', async () => {
    let f = capturar(200, { zona_horaria: 'America/Managua', ahora: '2026-12-07T18:00:00Z', comercios: [] });
    expect(await crearApi('t', BASE).horarios()).toEqual([]);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/comercios/horarios`);

    const cotizacion = { costo_envio_centavos: 6000, distancia_m: 4300, vence_en: '2026-12-07T18:10:00Z', cotizacion: 'x.y.z' };
    f = capturar(201, cotizacion);
    expect(await crearApi('t', BASE).cotizarEnvio('c', { lat: 12.12, lng: -86.25 })).toEqual(cotizacion);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/cotizaciones/envio`);
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ comercio_id: 'c', destino: { lat: 12.12, lng: -86.25 } }) });
  });

  it('un 422 trae el title del problema (así la app distingue "Cotización vencida")', async () => {
    capturar(422, { title: 'Cotización vencida', status: 422, detail: 'La cotización de envío venció: pide una nueva' });

    const error = await crearApi('t', BASE).seguimiento('p').catch((e) => e);

    expect(error).toBeInstanceOf(ErrorApi);
    expect(error).toMatchObject({ status: 422, titulo: 'Cotización vencida', message: 'La cotización de envío venció: pide una nueva' });
  });

  it('crearPedido hace POST con el cuerpo del contrato y el token', async () => {
    const f = capturar(201, { id: 'p', estado: 'CREADO' });
    const cuerpo = {
      cliente_id: 'u',
      comercio_id: 'c',
      moneda: 'NIO',
      items: [{ producto_id: 'x', nombre: 'Quesillo', cantidad: 1, precio_unitario_centavos: 6050 }],
      direccion_entrega: { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.256 },
      cotizacion_envio: 'x.y.z',
    };

    expect(await crearApi('t', BASE).crearPedido(cuerpo)).toEqual({ id: 'p', estado: 'CREADO' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${BASE}/pedidos`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(cuerpo);
    expect(init?.headers).toEqual(expect.objectContaining({ authorization: 'Bearer t' }));
  });

  it('pagar manda la Idempotency-Key del intento y el token de la tarjeta', async () => {
    const f = capturar(201, { id: 'pg', estado: 'APROBADO' });

    await crearApi('t', BASE).pagar('p', 'tok_visa_aprobada', 'clave-1');

    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${BASE}/pagos`);
    expect(init?.headers).toEqual(expect.objectContaining({ 'idempotency-key': 'clave-1' }));
    expect(JSON.parse(String(init?.body))).toEqual({ pedido_id: 'p', token_tarjeta: 'tok_visa_aprobada' });
  });

  it('cancelar hace POST /pedidos/{id}/cancelar; un 409 llega como ErrorApi', async () => {
    let f = capturar(200, { id: 'p', estado: 'CANCELADO' });
    expect(await crearApi('t', BASE).cancelar('p')).toEqual({ id: 'p', estado: 'CANCELADO' });
    expect(f.mock.calls[0][0]).toBe(`${BASE}/pedidos/p/cancelar`);

    f = capturar(409, { title: 'Ya no se puede cancelar', status: 409 });
    await expect(crearApi('t', BASE).cancelar('p')).rejects.toEqual(expect.objectContaining({ status: 409 }));
  });

  it('pedido hace GET /pedidos/{id}; 401 → SesionVencida', async () => {
    capturar(200, { id: 'p', estado: 'PENDIENTE_PAGO' });
    expect(await crearApi('t', BASE).pedido('p')).toEqual({ id: 'p', estado: 'PENDIENTE_PAGO' });
    capturar(401);
    await expect(crearApi('t', BASE).pedido('p')).rejects.toBeInstanceOf(SesionVencida);
  });
});
