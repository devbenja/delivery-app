// Todas las llamadas del panel. Solo habla con el API Gateway (/api/...), nunca con un servicio directo.
import type { Usuario } from './sesion';

export interface Producto {
  id: string;
  nombre: string;
  descripcion: string | null;
  precio_centavos: number;
  moneda: string;
  stock: number;
  disponible: boolean;
}

export interface Aviso {
  id: string;
  tipo: 'PEDIDO_NUEVO' | 'PEDIDO_RECIBIDO';
  titulo: string;
  mensaje: string;
  pedido_id: string;
  creado_en: string;
}

export interface LoginRespuesta {
  access_token: string;
  usuario: Usuario;
}

/** El gateway respondió 401: el token falta, es inválido o venció. */
export class SesionVencida extends Error {}

/** Cualquier otro error, con el texto del Problem Details (RFC 9457) si vino. */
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

export async function login(email: string, password: string): Promise<LoginRespuesta> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await errorDe(res);
  return res.json();
}

/** Las llamadas que van con el token del comercio. */
export function crearApi(token: string) {
  async function pedir<T>(metodo: string, url: string, body?: unknown): Promise<T> {
    const res = await fetch(url, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) throw new SesionVencida();
    if (!res.ok) throw await errorDe(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  return {
    menu: (comercioId: string) =>
      pedir<{ productos: Producto[] }>('GET', `/api/comercios/${encodeURIComponent(comercioId)}/productos`).then((m) => m.productos),
    crearProducto: (nuevo: { nombre: string; precio_centavos: number; moneda: string; stock: number }) =>
      pedir<Producto>('POST', '/api/productos', nuevo),
    actualizarProducto: (id: string, cambios: Partial<Pick<Producto, 'stock' | 'precio_centavos'>>) =>
      pedir<Producto>('PATCH', `/api/productos/${encodeURIComponent(id)}`, cambios),
    eliminarProducto: (id: string) => pedir<void>('DELETE', `/api/productos/${encodeURIComponent(id)}`),
    avisosNoLeidos: () => pedir<{ notificaciones: Aviso[]; no_leidas: number }>('GET', '/api/notificaciones?estado=no_leidas'),
    marcarLeido: (id: string) => pedir<void>('PUT', `/api/notificaciones/${encodeURIComponent(id)}/leida`),
  };
}

export type Api = ReturnType<typeof crearApi>;
