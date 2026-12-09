// Todas las llamadas del panel. Solo habla con el API Gateway (/api/...), nunca con un servicio directo.
import type { CrearCupon, Cupon } from './cupones';
import type { Sesion, Usuario } from './sesion';

export interface Producto {
  id: string;
  nombre: string;
  descripcion: string | null;
  precio_centavos: number;
  moneda: string;
  stock: number;
  disponible: boolean;
  /** (Fase 18) La foto, o null si no tiene (se muestra el ícono). */
  foto?: Foto | null;
}

/** Una foto en sus dos versiones (catálogo v0.4.0). */
export interface Foto {
  url: string;
  miniatura_url: string;
}

/** El pase para subir una foto: dos URLs prefirmadas (catálogo v0.4.0). */
export interface PaseDeSubida {
  subida_id: string;
  grande: { url: string; cabeceras: Record<string, string> };
  miniatura: { url: string; cabeceras: Record<string, string> };
}

export interface PedidoDeSubida {
  tipo: 'image/webp' | 'image/jpeg';
  bytes_grande: number;
  bytes_miniatura: number;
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

/** Lo que responden el login y la renovación (LoginResponse de contracts/api/usuarios.openapi.yaml v0.3.0). */
export interface LoginRespuesta {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
  usuario: Usuario;
}

export const aSesion = (r: LoginRespuesta, ahora = Date.now()): Sesion => ({
  token: r.access_token,
  refreshToken: r.refresh_token,
  venceEn: ahora + r.expires_in * 1000,
  usuario: r.usuario,
});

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

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Margen: el access token se renueva un poco antes de vencer, para no gastar una llamada en un 401. */
const MARGEN_MS = 30_000;

/**
 * Quien tiene la pulsera y sabe cambiarla. La renovación es de a una: si fallan cinco llamadas juntas, las cinco
 * esperan la MISMA renovación. Renovar dos veces con el mismo refresh token se vería como un robo y cerraría la sesión.
 */
export interface ManejoDeSesion {
  /** El access token, renovado antes si está por vencer. */
  tokenVigente(): Promise<string>;
  /** El servidor rechazó `rechazado`: entrega uno nuevo (o el que ya renovó otra llamada). */
  renovar(rechazado: string): Promise<string>;
  /** Cierra la sesión en el servidor. No falla: si no hay red, la sesión igual se olvida en esta pestaña. */
  cerrar(): Promise<void>;
}

export function crearManejoDeSesion(inicial: Sesion, alCambiar: (s: Sesion) => void): ManejoDeSesion {
  let actual = inicial;
  let enCurso: Promise<string> | null = null;

  function renovarYa(): Promise<string> {
    enCurso ??= (async () => {
      try {
        const res = await postJson('/api/auth/refresh', { refresh_token: actual.refreshToken });
        if (res.status === 401 || res.status === 400) throw new SesionVencida();
        if (!res.ok) throw await errorDe(res);
        actual = aSesion((await res.json()) as LoginRespuesta);
        alCambiar(actual);
        return actual.token;
      } finally {
        enCurso = null;
      }
    })();
    return enCurso;
  }

  return {
    tokenVigente: async () => (enCurso ? enCurso : Date.now() < actual.venceEn - MARGEN_MS ? actual.token : renovarYa()),
    renovar: async (rechazado) => (rechazado !== actual.token ? actual.token : renovarYa()),
    cerrar: async () => {
      await postJson('/api/auth/logout', { refresh_token: actual.refreshToken }).catch(() => undefined);
    },
  };
}

/** Un token fijo, sin renovación (para pruebas o herramientas). */
const tokenFijo = (token: string): ManejoDeSesion => ({
  tokenVigente: async () => token,
  renovar: async () => {
    throw new SesionVencida();
  },
  cerrar: async () => undefined,
});

/** Las llamadas que van con el token del comercio. Un 401 renueva la sesión y repite la llamada una vez. */
export function crearApi(sesion: ManejoDeSesion | string) {
  const manejo = typeof sesion === 'string' ? tokenFijo(sesion) : sesion;

  async function pedir<T>(metodo: string, url: string, body?: unknown, reintentar = true): Promise<T> {
    const token = await manejo.tokenVigente();
    const res = await fetch(url, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) {
      if (!reintentar) throw new SesionVencida();
      await manejo.renovar(token);
      return pedir<T>(metodo, url, body, false);
    }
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
    // Fotos (Fase 18): el gateway solo entrega el pase y confirma; los archivos se suben directo (src/fotos.ts).
    pedirSubidaFotoProducto: (id: string, pedido: PedidoDeSubida) => pedir<PaseDeSubida>('POST', `/api/productos/${encodeURIComponent(id)}/foto/subida`, pedido),
    confirmarFotoProducto: (id: string, subidaId: string) => pedir<Producto>('PUT', `/api/productos/${encodeURIComponent(id)}/foto`, { subida_id: subidaId }),
    quitarFotoProducto: (id: string) => pedir<void>('DELETE', `/api/productos/${encodeURIComponent(id)}/foto`),
    pedirSubidaFotoComercio: (pedido: PedidoDeSubida) => pedir<PaseDeSubida>('POST', '/api/comercios/me/foto/subida', pedido),
    confirmarFotoComercio: (subidaId: string) => pedir<{ comercio_id: string; foto: Foto }>('PUT', '/api/comercios/me/foto', { subida_id: subidaId }),
    quitarFotoComercio: () => pedir<void>('DELETE', '/api/comercios/me/foto'),
    /** La foto de cada comercio (pública): el panel busca la suya. */
    fotosDeComercios: () => pedir<{ comercios: { comercio_id: string; foto: Foto }[] }>('GET', '/api/comercios/fotos').then((r) => r.comercios),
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
    /** Cierra todas las sesiones del comercio, en todos sus dispositivos (usuarios v0.3.0). */
    cerrarTodasLasSesiones: () => pedir<void>('DELETE', '/api/usuarios/me/sesiones'),
    // Cupones (Fase 22): los de este comercio.
    cupones: () => pedir<{ cupones: Cupon[] }>('GET', '/api/cupones').then((r) => r.cupones),
    crearCupon: (cuerpo: CrearCupon) => pedir<Cupon>('POST', '/api/cupones', cuerpo),
    desactivarCupon: (id: string) => pedir<Cupon>('POST', `/api/cupones/${encodeURIComponent(id)}/desactivar`),
    accionPedido: (id: string, accion: AccionPedido) => pedir<PedidoEnCurso>('POST', `/api/pedidos/${encodeURIComponent(id)}/${accion}`),
  };
}

export type Api = ReturnType<typeof crearApi>;
