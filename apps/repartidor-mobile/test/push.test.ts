// Fase 19: activar los avisos del celular. Expo se reemplaza por un "notificador" falso: estos tests corren en Node.
import { crearApi } from '../src/api';
import { activarAvisos, desactivarAvisos, pedidoDelAviso, type Notificador } from '../src/push';

const TOKEN = 'ExponentPushToken[rep456]';

function notificador(cambios: Partial<Notificador> = {}): Notificador & { llamadas: string[] } {
  const llamadas: string[] = [];
  return {
    llamadas,
    plataforma: 'android',
    esCelular: true,
    prepararCanal: async () => void llamadas.push('canal'),
    pedirPermiso: async () => (llamadas.push('permiso'), true),
    obtenerToken: async () => (llamadas.push('token'), TOKEN),
    ...cambios,
  };
}

function apiFalsa() {
  const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', f);
  return { api: crearApi('t', 'http://gw.test/api'), f };
}

describe('avisos al celular (Fase 19)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pide permiso, obtiene el token y registra el celular en el gateway', async () => {
    const { api, f } = apiFalsa();
    const n = notificador();

    expect(await activarAvisos(api, n)).toEqual({ estado: 'activos', token: TOKEN });

    expect(n.llamadas).toEqual(['canal', 'permiso', 'token']);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('http://gw.test/api/notificaciones/dispositivos');
    expect(init).toMatchObject({ method: 'POST' });
    expect(JSON.parse(init!.body as string)).toEqual({ token: TOKEN, plataforma: 'android' });
  });

  it('en el navegador o en un simulador no hay avisos (y no se llama al gateway)', async () => {
    const { api, f } = apiFalsa();

    expect(await activarAvisos(api, notificador({ plataforma: 'web' }))).toEqual({ estado: 'no-disponible' });
    expect(await activarAvisos(api, notificador({ esCelular: false }))).toEqual({ estado: 'no-disponible' });
    expect(f).not.toHaveBeenCalled();
  });

  it('si la persona no da permiso, no se registra nada', async () => {
    const { api, f } = apiFalsa();

    expect(await activarAvisos(api, notificador({ pedirPermiso: async () => false }))).toEqual({ estado: 'sin-permiso' });
    expect(f).not.toHaveBeenCalled();
  });

  it('si Expo no da un token (p. ej. falta el projectId), los avisos quedan apagados sin romper la app', async () => {
    const { api } = apiFalsa();

    expect(await activarAvisos(api, notificador({ obtenerToken: async () => null }))).toEqual({ estado: 'no-disponible' });
    expect(await activarAvisos(api, notificador({ obtenerToken: async () => Promise.reject(new Error('sin projectId')) }))).toEqual({ estado: 'no-disponible' });
  });

  it('si el gateway falla al registrar, la app sigue (los avisos quedan apagados)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ title: 'caído' }), { status: 502 })));

    expect(await activarAvisos(crearApi('t', 'http://gw.test/api'), notificador())).toEqual({ estado: 'no-disponible' });
  });

  it('al cerrar sesión da de baja el celular (con el token codificado para URL); si falla, no bloquea la salida', async () => {
    const { api, f } = apiFalsa();

    await desactivarAvisos(api, TOKEN);
    expect(f.mock.calls[0][0]).toBe('http://gw.test/api/notificaciones/dispositivos/ExponentPushToken%5Brep456%5D');
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'DELETE' });

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('sin red'))));
    await expect(desactivarAvisos(api, TOKEN)).resolves.toBeUndefined();
    await expect(desactivarAvisos(api, null)).resolves.toBeUndefined();
  });

  it('tocar un aviso lleva a su pedido (solo si trae un id válido)', () => {
    const id = '3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b';
    expect(pedidoDelAviso({ pedido_id: id, tipo: 'PEDIDO_ASIGNADO' })).toBe(id);
    expect(pedidoDelAviso({ pedido_id: 'nada' })).toBeNull();
    expect(pedidoDelAviso(undefined)).toBeNull();
  });

  it('preferencias: lee y cambia por el gateway', async () => {
    const lista = { preferencias: [{ tipo: 'PEDIDO_PARA_RETIRAR', descripcion: 'Cuando…', activa: false }] };
    const f = vi.fn(async () => new Response(JSON.stringify(lista), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const api = crearApi('t', 'http://gw.test/api');

    expect(await api.preferenciasDeAvisos()).toEqual(lista.preferencias);
    await api.cambiarPreferenciasDeAvisos({ PEDIDO_PARA_RETIRAR: true });
    expect(f.mock.calls[1]).toEqual(['http://gw.test/api/notificaciones/preferencias', expect.objectContaining({ method: 'PUT' })]);
    expect(JSON.parse((f.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({ preferencias: { PEDIDO_PARA_RETIRAR: true } });
  });
});
