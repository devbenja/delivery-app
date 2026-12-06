// Las llamadas de la app del repartidor. Solo habla con el API Gateway.
import { API_URL } from './config';

export interface Punto {
  lat: number;
  lng: number;
}

export interface Asignacion {
  pedido_id: string;
  /** `ASIGNADO` = todavía tiene que retirarlo; `EN_CAMINO` = ya lo lleva (despacho.openapi v0.2.0). */
  estado: 'ASIGNADO' | 'EN_CAMINO';
  /** `true` cuando el comercio lo marcó listo: recién ahí se puede retirar. */
  listo_para_retirar: boolean;
  retiro: Punto | null;
  entrega: Punto & { calle: string };
}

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
  async function pedir<T>(metodo: string, ruta: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) throw new SesionVencida();
    if (!res.ok) throw await errorDe(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  return {
    informarUbicacion: (punto: Punto) => pedir<void>('PUT', '/repartidores/me/ubicacion', { lat: punto.lat, lng: punto.lng }),
    miAsignacion: () => pedir<{ pedido: Asignacion | null }>('GET', '/repartidores/me/asignacion').then((r) => r.pedido),
    marcarRetirado: (pedidoId: string) => pedir<void>('PUT', `/pedidos/${encodeURIComponent(pedidoId)}/retirado`),
    marcarEntregado: (pedidoId: string) => pedir<void>('PUT', `/pedidos/${encodeURIComponent(pedidoId)}/entregado`),
  };
}

export type Api = ReturnType<typeof crearApi>;
