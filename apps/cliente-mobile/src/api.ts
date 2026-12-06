// Las llamadas HTTP de la app del cliente. Solo habla con el API Gateway.
import { API_URL } from './config';
import type { ProductoMenu } from './carrito';
import type { EstadoPedido, MotivoCancelacion, MotivoRechazo } from './pedido-flujo';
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

export interface Comercio {
  id: string;
  nombre: string;
}

export interface Direccion {
  calle: string;
  referencia?: string;
  lat: number;
  lng: number;
}

export interface CrearPedido {
  cliente_id: string;
  comercio_id: string;
  moneda: string;
  items: { producto_id: string; nombre: string; cantidad: number; precio_unitario_centavos: number }[];
  direccion_entrega: Direccion;
  notas?: string;
}

export interface Pedido {
  id: string;
  estado: EstadoPedido;
  total_centavos: number;
  moneda: string;
  motivo_cancelacion: MotivoCancelacion | null;
  vence_pago_en: string;
}

export interface Pago {
  id: string;
  estado: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO' | 'REEMBOLSADO';
  motivo_rechazo: MotivoRechazo | null;
}

export function crearApi(token: string, base = API_URL) {
  async function pedir<T>(ruta: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
    const res = await fetch(`${base}${ruta}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    if (res.status === 401) throw new SesionVencida();
    if (!res.ok) throw await errorDe(res);
    return (await res.json()) as T;
  }
  const id = encodeURIComponent;

  return {
    seguimiento: (pedidoId: string) => pedir<SeguimientoInicial>(`/pedidos/${id(pedidoId)}/seguimiento`),
    comercios: async () => (await pedir<{ comercios: Comercio[] }>('/comercios')).comercios,
    menu: async (comercioId: string) => (await pedir<{ productos: ProductoMenu[] }>(`/comercios/${id(comercioId)}/productos`)).productos,
    crearPedido: (cuerpo: CrearPedido) => pedir<Pedido>('/pedidos', { method: 'POST', body: cuerpo }),
    pedido: (pedidoId: string) => pedir<Pedido>(`/pedidos/${id(pedidoId)}`),
    cancelar: (pedidoId: string) => pedir<Pedido>(`/pedidos/${id(pedidoId)}/cancelar`, { method: 'POST' }),
    /** La clave de idempotencia es una por intento: si se reintenta el mismo intento, se repite la misma. */
    pagar: (pedidoId: string, tokenTarjeta: string, claveIdempotencia: string) =>
      pedir<Pago>('/pagos', { method: 'POST', body: { pedido_id: pedidoId, token_tarjeta: tokenTarjeta }, headers: { 'idempotency-key': claveIdempotencia } }),
  };
}

/** El WebSocket vive en el mismo gateway: misma dirección, cambiando http→ws (https→wss). */
export function urlSeguimiento(base = API_URL): string {
  return `${base.replace(/^http/, 'ws')}/seguimiento`;
}
