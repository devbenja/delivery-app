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

/** Un pedido en curso del comercio (esquema Pedido de contracts/api/pedidos.openapi.yaml v0.6.0). */
export interface PedidoEnCurso {
  id: string;
  estado: 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';
  items: { producto_id: string; nombre: string; cantidad: number; precio_unitario_centavos: number }[];
  /** Lo que cobra el comercio: la suma de los productos (el envío no es suyo). */
  subtotal_centavos: number;
  costo_envio_centavos: number;
  /** Lo que pagó el cliente: subtotal + envío. */
  total_centavos: number;
  moneda: string;
  direccion_entrega: { calle: string; referencia?: string };
  notas: string | null;
  creado_en: string;
}

/** Lo que el comercio puede hacer con un pedido: cada una es un paso de la máquina de estados. */
export type AccionPedido = 'aceptar' | 'rechazar' | 'listo';

/** Una página del historial: `siguiente_cursor` es el marcapáginas (opaco) para pedir la siguiente; null = no hay más. */
export interface PaginaPedidos {
  pedidos: PedidoEnCurso[];
  siguiente_cursor: string | null;
}

/** El resumen del día del comercio (hora de Managua). */
export interface ResumenDelDia {
  fecha: string;
  moneda: string;
  entregados: number;
  total_vendido_centavos: number;
  en_curso: number;
  rechazados: number;
}

export const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] as const;
export type Dia = (typeof DIAS)[number];
/** Una franja en hora de Managua, "HH:MM"; `cierra` puede ser "24:00" (medianoche). */
export interface Franja {
  abre: string;
  cierra: string;
}
export type Semana = Record<Dia, Franja[]>;

/** El horario del comercio (esquema HorarioComercio de contracts/api/catalogo.openapi.yaml v0.2.0). */
export interface HorarioComercio {
  comercio_id: string;
  zona_horaria: 'America/Managua';
  configurado: boolean;
  abierto_ahora: boolean;
  semana: Semana;
  actualizado_en: string | null;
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
    /** Qué campo está mal y por qué (los 400 de validación). */
    readonly errores: { campo: string; mensaje: string }[] = [],
  ) {
    super(mensaje);
  }
}

async function errorDe(res: Response): Promise<ErrorApi> {
  const problema = (await res.json().catch(() => ({}))) as { title?: string; detail?: string; errores?: { campo: string; mensaje: string }[] };
  return new ErrorApi(res.status, problema.detail ?? problema.title ?? `Error ${res.status}`, problema.errores ?? []);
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
    pedidosActivos: () => pedir<{ pedidos: PedidoEnCurso[] }>('GET', '/api/pedidos/activos').then((r) => r.pedidos),
    historial: ({ estado, cursor, limite }: { estado?: string[]; cursor?: string | null; limite?: number } = {}) => {
      const q = new URLSearchParams();
      if (estado?.length) q.set('estado', estado.join(','));
      if (limite) q.set('limite', String(limite));
      if (cursor) q.set('cursor', cursor);
      return pedir<PaginaPedidos>('GET', `/api/pedidos?${q.toString()}`);
    },
    resumenDelDia: () => pedir<ResumenDelDia>('GET', '/api/pedidos/resumen'),
    horario: () => pedir<HorarioComercio>('GET', '/api/comercios/me/horario'),
    guardarHorario: (semana: Semana) => pedir<HorarioComercio>('PUT', '/api/comercios/me/horario', { semana }),
    accionPedido: (id: string, accion: AccionPedido) => pedir<PedidoEnCurso>('POST', `/api/pedidos/${encodeURIComponent(id)}/${accion}`),
  };
}

export type Api = ReturnType<typeof crearApi>;
