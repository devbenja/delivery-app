import { crearApi, ErrorApi, login, SesionVencida, urlSeguimiento } from '../src/api';

const BASE = 'http://gateway.test/api';

function respuesta(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('api del cliente', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('login devuelve token y usuario', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { access_token: 't', usuario: { id: 'u', nombre: 'Leo', rol: 'CLIENTE' } })));

    expect(await login('leo@example.com', 'x', BASE)).toEqual({ token: 't', usuario: { id: 'u', nombre: 'Leo', rol: 'CLIENTE' } });
  });

  it('seguimiento hace GET con el token y devuelve la foto del pedido', async () => {
    const foto = { pedido_id: 'p', estado: 'BUSCANDO_REPARTIDOR', repartidor: null, entrega: { calle: 'x', lat: 0, lng: 0 }, eta: null };
    const fetchFalso = vi.fn(async () => respuesta(200, foto));
    vi.stubGlobal('fetch', fetchFalso);

    expect(await crearApi('t', BASE).seguimiento('p')).toEqual(foto);
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/pedidos/p/seguimiento`, expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer t' }) }));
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
