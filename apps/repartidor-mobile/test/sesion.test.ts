// La sesión de la app del repartidor (contracts/api/usuarios.openapi.yaml v0.3.0, "Sesiones"):
// la pulsera (access token) dura 15 minutos y se cambia sola con el comprobante (refresh token).
import { crearApi, crearManejoDeSesion, login, SesionVencida, type Sesion } from '../src/api';

const BASE = 'http://gateway.test/api';
const REFRESH = 'r'.repeat(43);
const usuario = { id: 'u', nombre: 'Rita', rol: 'REPARTIDOR' };

function respuesta(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const sesionDe = (venceEnMs = 15 * 60_000): Sesion => ({ token: 'viejo', refreshToken: REFRESH, venceEn: Date.now() + venceEnMs, usuario });

/** Un gateway de mentira: el access token "viejo" está vencido; renovar entrega "nuevo-N". */
function gatewayFalso({ sesionCerrada = false } = {}) {
  let renovaciones = 0;
  const llamadas: { url: string; metodo: string; auth: string | null; body?: unknown }[] = [];
  const fetchFalso = vi.fn(async (url: string, init: RequestInit = {}) => {
    const metodo = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('authorization');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    llamadas.push({ url, metodo, auth, body });
    if (url === `${BASE}/auth/refresh`) {
      if (sesionCerrada) return respuesta(401, { title: 'No autenticado', status: 401 });
      renovaciones++;
      return respuesta(200, { access_token: `nuevo-${renovaciones}`, token_type: 'Bearer', expires_in: 900, refresh_token: 'n'.repeat(43), refresh_expires_in: 2592000, usuario });
    }
    if (url === `${BASE}/auth/logout`) return respuesta(204);
    if (auth === 'Bearer viejo') return respuesta(401, { title: 'No autenticado', status: 401 });
    if (url === `${BASE}/usuarios/me/sesiones`) return respuesta(204);
    return respuesta(200, { pedido: null });
  });
  vi.stubGlobal('fetch', fetchFalso);
  return { llamadas, renovacionesA: () => llamadas.filter((l) => l.url.endsWith('/auth/refresh')) };
}

describe('sesión del repartidor', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('login devuelve la sesión: access token, refresh token, cuándo vence y el usuario', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respuesta(200, { access_token: 't', expires_in: 900, refresh_token: REFRESH, refresh_expires_in: 2592000, usuario })),
    );
    const antes = Date.now();

    const s = await login('rita@example.com', 'x', BASE);

    expect(s).toMatchObject({ token: 't', refreshToken: REFRESH, usuario });
    expect(s.venceEn).toBeGreaterThanOrEqual(antes + 900_000);
  });

  it('un 401 renueva la sesión con el refresh token y repite la llamada con el token nuevo', async () => {
    const gw = gatewayFalso();
    const alCambiar = vi.fn();
    const api = crearApi(crearManejoDeSesion(sesionDe(), { base: BASE, alCambiar }), BASE);

    expect(await api.miAsignacion()).toBeNull();

    expect(gw.renovacionesA()[0].body).toEqual({ refresh_token: REFRESH });
    expect(gw.llamadas.at(-1)!.auth).toBe('Bearer nuevo-1');
    expect(alCambiar).toHaveBeenCalledWith(expect.objectContaining({ token: 'nuevo-1', refreshToken: 'n'.repeat(43) }));
  });

  it('varias llamadas que fallan juntas esperan UNA sola renovación', async () => {
    const gw = gatewayFalso();
    const api = crearApi(crearManejoDeSesion(sesionDe(), { base: BASE }), BASE);

    await Promise.all([api.miAsignacion(), api.miAsignacion(), api.miAsignacion()]);

    expect(gw.renovacionesA()).toHaveLength(1);
  });

  it('si está por vencer, renueva antes de llamar', async () => {
    const gw = gatewayFalso();
    const api = crearApi(crearManejoDeSesion(sesionDe(10_000), { base: BASE }), BASE);

    await api.miAsignacion();

    expect(gw.llamadas.map((l) => l.auth)).toEqual([null, 'Bearer nuevo-1']);
  });

  it('si la sesión se cerró en el servidor (renovar → 401), SesionVencida', async () => {
    gatewayFalso({ sesionCerrada: true });
    const api = crearApi(crearManejoDeSesion(sesionDe(), { base: BASE }), BASE);

    await expect(api.miAsignacion()).rejects.toBeInstanceOf(SesionVencida);
  });

  it('cerrar avisa al servidor con el refresh token, y no falla sin red', async () => {
    const gw = gatewayFalso();
    await crearManejoDeSesion(sesionDe(), { base: BASE }).cerrar();
    expect(gw.llamadas[0]).toMatchObject({ url: `${BASE}/auth/logout`, metodo: 'POST', body: { refresh_token: REFRESH } });

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('sin red'))));
    await expect(crearManejoDeSesion(sesionDe(), { base: BASE }).cerrar()).resolves.toBeUndefined();
  });

  it('cerrar todas las sesiones: DELETE /usuarios/me/sesiones con el token', async () => {
    const gw = gatewayFalso();
    const api = crearApi(crearManejoDeSesion({ ...sesionDe(), token: 'vigente' }, { base: BASE }), BASE);

    await api.cerrarTodasLasSesiones();

    expect(gw.llamadas[0]).toMatchObject({ url: `${BASE}/usuarios/me/sesiones`, metodo: 'DELETE', auth: 'Bearer vigente' });
  });
});
