// Las llamadas HTTP de la app del cliente. Solo habla con el API Gateway.
import { API_URL } from './config';
import type { SeguimientoInicial } from './seguimiento-socket';

export interface Usuario {
  id: string;
  nombre: string;
  rol: string;
}

/** El gateway respondió 401: el token falta, es inválido o venció. */
export class SesionVencida extends Error {}

export class ErrorApi extends Error {
  constructor(
    readonly status: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

async function errorDe(res: Response): Promise<ErrorApi> {
  const problema = (await res.json().catch(() => ({}))) as { title?: string; detail?: string };
  return new ErrorApi(res.status, problema.detail ?? problema.title ?? `Error ${res.status}`);
}

export async function login(email: string, password: string, base = API_URL): Promise<{ token: string; usuario: Usuario }> {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await errorDe(res);
  const cuerpo = (await res.json()) as { access_token: string; usuario: Usuario };
  return { token: cuerpo.access_token, usuario: cuerpo.usuario };
}

export function crearApi(token: string, base = API_URL) {
  return {
    async seguimiento(pedidoId: string): Promise<SeguimientoInicial> {
      const res = await fetch(`${base}/pedidos/${encodeURIComponent(pedidoId)}/seguimiento`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      });
      if (res.status === 401) throw new SesionVencida();
      if (!res.ok) throw await errorDe(res);
      return (await res.json()) as SeguimientoInicial;
    },
  };
}

/** El WebSocket vive en el mismo gateway: misma dirección, cambiando http→ws (https→wss). */
export function urlSeguimiento(base = API_URL): string {
  return `${base.replace(/^http/, 'ws')}/seguimiento`;
}
