import { crearApi, ErrorApi, login, SesionVencida } from '../src/api';

const BASE = 'http://gateway.test/api';

function respuesta(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('api del repartidor', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('login devuelve token y usuario', async () => {
    const fetchFalso = vi.fn(async () => respuesta(200, { access_token: 't', token_type: 'Bearer', expires_in: 3600, usuario: { id: 'u', nombre: 'Ana', rol: 'REPARTIDOR' } }));
    vi.stubGlobal('fetch', fetchFalso);

    expect(await login('ana@example.com', 'secreto', BASE)).toEqual({ token: 't', usuario: { id: 'u', nombre: 'Ana', rol: 'REPARTIDOR' } });
    expect(fetchFalso).toHaveBeenCalledWith(`${BASE}/auth/login`, expect.objectContaining({ method: 'POST' }));
  });

  it('informa la ubicación con PUT y el token', async () => {
    const fetchFalso = vi.fn(async () => respuesta(204));
    vi.stubGlobal('fetch', fetchFalso);

    await crearApi('t', BASE).informarUbicacion({ lat: 1, lng: 2 });

    expect(fetchFalso).toHaveBeenCalledWith(
      `${BASE}/repartidores/me/ubicacion`,
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ lat: 1, lng: 2 }), headers: expect.objectContaining({ authorization: 'Bearer t' }) }),
    );
  });

  it('informa solo lat y lng aunque el punto traiga otros datos', async () => {
    const fetchFalso = vi.fn(async () => respuesta(204));
    vi.stubGlobal('fetch', fetchFalso);

    await crearApi('t', BASE).informarUbicacion({ lat: 1, lng: 2, calle: 'x' } as { lat: number; lng: number });

    expect(fetchFalso).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: JSON.stringify({ lat: 1, lng: 2 }) }));
  });

  it('miAsignacion devuelve el pedido o null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { pedido: null })));

    expect(await crearApi('t', BASE).miAsignacion()).toBeNull();
  });

  it('marcarRetirado y marcarEntregado usan PUT /pedidos/{id}/retirado|entregado', async () => {
    const fetchFalso = vi.fn(async () => respuesta(204));
    vi.stubGlobal('fetch', fetchFalso);
    const api = crearApi('t', BASE);

    await api.marcarRetirado('p-1');
    await api.marcarEntregado('p-1');

    expect(fetchFalso).toHaveBeenNthCalledWith(1, `${BASE}/pedidos/p-1/retirado`, expect.objectContaining({ method: 'PUT' }));
    expect(fetchFalso).toHaveBeenNthCalledWith(2, `${BASE}/pedidos/p-1/entregado`, expect.objectContaining({ method: 'PUT' }));
  });

  it('retirar antes de que el comercio lo marque listo → ErrorApi 409', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(409, { title: 'Paso inválido', status: 409, detail: 'El comercio todavía no lo marcó listo' })));
    await expect(crearApi('t', BASE).marcarRetirado('p')).rejects.toEqual(expect.objectContaining({ status: 409 }));
  });

  it('401 → SesionVencida; otros errores → ErrorApi con el detalle del Problem Details', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401)));
    await expect(crearApi('t', BASE).marcarEntregado('p')).rejects.toBeInstanceOf(SesionVencida);

    vi.stubGlobal('fetch', vi.fn(async () => respuesta(404, { title: 'No encontrado', status: 404, detail: 'No existe el pedido p' })));
    await expect(crearApi('t', BASE).marcarEntregado('p')).rejects.toEqual(expect.objectContaining({ status: 404, message: 'No existe el pedido p' }));
    await expect(crearApi('t', BASE).marcarEntregado('p')).rejects.toBeInstanceOf(ErrorApi);
  });
});
