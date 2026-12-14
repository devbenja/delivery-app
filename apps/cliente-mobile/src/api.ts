// Las llamadas HTTP de la app del cliente. Solo habla con el API Gateway.
import { API_URL } from './config';
import type { ProductoMenu } from './carrito';
import type { Foto } from './fotos';
import type { PreferenciaDeAviso } from './push';
import type { Semana } from './envio';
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
    /** El `title` del Problem Details (p. ej. "Cotización vencida"): para decidir qué hacer, no para mostrar. */
    readonly titulo?: string,
  ) {
    super(mensaje);
  }
}

async function errorDe(res: Response): Promise<ErrorApi> {
  const problema = (await res.json().catch(() => ({}))) as { title?: string; detail?: string };
  return new ErrorApi(res.status, problema.detail ?? problema.title ?? `Error ${res.status}`, problema.title);
}

/** La sesión en la app (en memoria: se pierde al cerrar la app). */
export interface Sesion {
  /** El access token (JWT): dura 15 minutos. */
  token: string;
  /** El refresh token: con él se pide un access token nuevo. Cambia en cada renovación. */
  refreshToken: string;
  /** Cuándo vence el access token (milisegundos desde 1970). */
  venceEn: number;
  usuario: Usuario;
}

/** LoginResponse de contracts/api/usuarios.openapi.yaml v0.3.0 (login y renovación). */
interface RespuestaSesion {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  usuario: Usuario;
}

const aSesion = (r: RespuestaSesion, ahora = Date.now()): Sesion => ({
  token: r.access_token,
  refreshToken: r.refresh_token,
  venceEn: ahora + r.expires_in * 1000,
  usuario: r.usuario,
});

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export async function login(email: string, password: string, base = API_URL): Promise<Sesion> {
  const res = await postJson(`${base}/auth/login`, { email, password });
  if (!res.ok) throw await errorDe(res);
  return aSesion((await res.json()) as RespuestaSesion);
}

/** Lo que pide el formulario "Crear cuenta". */
export interface DatosRegistro {
  nombre: string;
  email: string;
  password: string;
}

/** (Fase 25) Crea una cuenta de cliente. No abre la sesión: para eso está `login`. */
export async function registrar({ nombre, email, password }: DatosRegistro, base = API_URL): Promise<void> {
  const res = await postJson(`${base}/auth/registro`, { nombre: nombre.trim(), email: email.trim(), password, rol: 'CLIENTE' });
  if (!res.ok) throw await errorDe(res);
}

/** Margen: el access token se renueva un poco antes de vencer, para no gastar una llamada en un 401. */
const MARGEN_MS = 30_000;

/**
 * Quien tiene la pulsera y sabe cambiarla. La renovación es de a una: si fallan varias llamadas juntas, todas
 * esperan la MISMA renovación. Renovar dos veces con el mismo refresh token se vería como un robo y cerraría la sesión.
 */
export interface ManejoDeSesion {
  /** El access token, renovado antes si está por vencer. */
  tokenVigente(): Promise<string>;
  /** El servidor rechazó `rechazado`: entrega uno nuevo (o el que ya renovó otra llamada). */
  renovar(rechazado: string): Promise<string>;
  /** Cierra la sesión en el servidor. No falla: sin red, la sesión igual se olvida en el teléfono. */
  cerrar(): Promise<void>;
}

export function crearManejoDeSesion(inicial: Sesion, { base = API_URL, alCambiar }: { base?: string; alCambiar?: (s: Sesion) => void } = {}): ManejoDeSesion {
  let actual = inicial;
  let enCurso: Promise<string> | null = null;

  function renovarYa(): Promise<string> {
    enCurso ??= (async () => {
      try {
        const res = await postJson(`${base}/auth/refresh`, { refresh_token: actual.refreshToken });
        if (res.status === 401 || res.status === 400) throw new SesionVencida();
        if (!res.ok) throw await errorDe(res);
        actual = aSesion((await res.json()) as RespuestaSesion);
        alCambiar?.(actual);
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
      await postJson(`${base}/auth/logout`, { refresh_token: actual.refreshToken }).catch(() => undefined);
    },
  };
}

/** Un token fijo, sin renovación (pruebas). */
const tokenFijo = (token: string): ManejoDeSesion => ({
  tokenVigente: async () => token,
  renovar: async () => {
    throw new SesionVencida();
  },
  cerrar: async () => undefined,
});

export interface Comercio {
  id: string;
  nombre: string;
  /** (Fase 18) La foto del local, si la app ya la conoce (sale de GET /comercios/fotos). */
  foto?: Foto | null;
  /** (Fase 20) Su promedio de estrellas, si la app ya lo conoce (sale de GET /comercios/calificaciones). */
  calificacion?: PromedioDeComercio | null;
}

export interface Direccion {
  calle: string;
  referencia?: string;
  lat: number;
  lng: number;
}

/** (Fase 25) Lo que se manda para guardar o corregir una dirección de la libreta. */
export interface DireccionNueva extends Direccion {
  nombre: string;
}

/** (Fase 25) Una dirección de la libreta (usuarios v0.5.0). La predeterminada es a donde va el próximo pedido. */
export interface DireccionGuardada {
  id: string;
  nombre: string;
  calle: string;
  referencia: string | null;
  lat: number;
  lng: number;
  predeterminada: boolean;
}

export interface CrearPedido {
  cliente_id: string;
  comercio_id: string;
  moneda: string;
  items: { producto_id: string; nombre: string; cantidad: number; precio_unitario_centavos: number }[];
  direccion_entrega: Direccion;
  notas?: string;
  /** (Fase 14) La cotización firmada de despacho, tal cual. */
  cotizacion_envio: string;
  /** (Fase 22) El cupón a canjear; si no sirve, el pedido no se crea (422 Cupón inválido). */
  codigo_cupon?: string;
}

/** (Fase 22) Lo que responde POST /cupones/validar: cuánto descuenta, sin reservar nada. */
export interface CuponAplicable {
  codigo: string;
  descripcion: string;
  descuento_centavos: number;
}

/** Lo que responde POST /cotizaciones/envio (despacho v0.4.0). */
export interface CotizacionEnvio {
  costo_envio_centavos: number;
  distancia_m: number;
  fuente: 'OSRM' | 'ESTIMADA';
  vence_en: string;
  cotizacion: string;
}

/** Un resultado de la búsqueda (GET /productos/buscar, catálogo v0.3.0): un producto de cualquier comercio. */
export interface ProductoEncontrado extends ProductoMenu {
  comercio_id: string;
  descripcion: string | null;
  /** De 0 a 1: cuánto se parece a lo buscado. Ya vienen ordenados de mayor a menor. */
  relevancia: number;
}

/** Cuántos resultados trae la búsqueda. */
export const RESULTADOS_BUSQUEDA = 20;

/** Un comercio con horario cargado (GET /comercios/horarios, catálogo v0.2.0). */
export interface HorarioDeComercio {
  comercio_id: string;
  abierto_ahora: boolean;
  semana: Semana;
}

export interface ItemPedido {
  producto_id: string;
  nombre: string;
  cantidad: number;
  precio_unitario_centavos: number;
}

export interface Pedido {
  id: string;
  comercio_id: string;
  estado: EstadoPedido;
  items: ItemPedido[];
  /** (Fase 14) Los productos; los pedidos anteriores tienen el total. */
  subtotal_centavos: number;
  costo_envio_centavos: number;
  total_centavos: number;
  /** (Fase 22) Lo que descontó el cupón y cuál fue. Los pedidos de antes no lo traen. */
  descuento_centavos?: number;
  codigo_cupon?: string | null;
  moneda: string;
  motivo_cancelacion: MotivoCancelacion | null;
  vence_pago_en: string;
  creado_en: string;
  /** (Fase 20) Quién lo entregó y cuándo; null hasta ENTREGADO. Los pedidos de antes no los traen. */
  repartidor_id?: string | null;
  entregado_en?: string | null;
  /** (Fase 20) Las estrellas que dio el cliente, o null si todavía no calificó. */
  calificacion?: { comercio: number; repartidor: number; creada_en: string } | null;
}

/** (Fase 20) El promedio de estrellas de un comercio (GET /comercios/calificaciones). */
export interface PromedioDeComercio {
  comercio_id: string;
  promedio: number;
  cantidad: number;
}

/** (Fase 20) Lo que manda el cliente al calificar. */
export interface CalificarPedido {
  comercio: { estrellas: number; comentario?: string };
  repartidor: { estrellas: number; comentario?: string };
}

/** Una página de "Mis pedidos" (GET /pedidos, v0.5.0). `siguiente_cursor` es opaco: se devuelve tal cual. */
export interface PaginaPedidos {
  pedidos: Pedido[];
  siguiente_cursor: string | null;
}

/** Cuántos pedidos trae cada página de "Mis pedidos". */
export const PEDIDOS_POR_PAGINA = 10;

export interface Pago {
  id: string;
  estado: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO' | 'REEMBOLSADO';
  motivo_rechazo: MotivoRechazo | null;
}

/** Las llamadas con la sesión del cliente. Un 401 renueva la sesión y repite la llamada una vez. */
export function crearApi(sesion: ManejoDeSesion | string, base = API_URL) {
  const manejo = typeof sesion === 'string' ? tokenFijo(sesion) : sesion;

  async function pedir<T>(ruta: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}, reintentar = true): Promise<T> {
    const token = await manejo.tokenVigente();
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
    if (res.status === 401) {
      if (!reintentar) throw new SesionVencida();
      await manejo.renovar(token);
      return pedir<T>(ruta, init, false);
    }
    if (!res.ok) throw await errorDe(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }
  const id = encodeURIComponent;

  return {
    /** Cierra todas las sesiones del cliente, en todos sus dispositivos (usuarios v0.3.0). */
    cerrarTodasLasSesiones: () => pedir<void>('/usuarios/me/sesiones', { method: 'DELETE' }),
    // La libreta de direcciones (Fase 25).
    direcciones: async () => (await pedir<{ direcciones: DireccionGuardada[] }>('/usuarios/me/direcciones')).direcciones,
    guardarDireccion: (d: DireccionNueva) => pedir<DireccionGuardada>('/usuarios/me/direcciones', { method: 'POST', body: d }),
    cambiarDireccion: (direccionId: string, d: DireccionNueva) => pedir<DireccionGuardada>(`/usuarios/me/direcciones/${id(direccionId)}`, { method: 'PUT', body: d }),
    elegirDireccion: (direccionId: string) => pedir<void>(`/usuarios/me/direcciones/${id(direccionId)}/predeterminada`, { method: 'PUT' }),
    borrarDireccion: (direccionId: string) => pedir<void>(`/usuarios/me/direcciones/${id(direccionId)}`, { method: 'DELETE' }),
    // Avisos al celular (Fase 19, src/push.ts).
    registrarDispositivo: (token: string, plataforma: 'ios' | 'android') => pedir<void>('/notificaciones/dispositivos', { method: 'POST', body: { token, plataforma } }),
    darDeBajaDispositivo: (token: string) => pedir<void>(`/notificaciones/dispositivos/${encodeURIComponent(token)}`, { method: 'DELETE' }),
    preferenciasDeAvisos: async () => (await pedir<{ preferencias: PreferenciaDeAviso[] }>('/notificaciones/preferencias')).preferencias,
    cambiarPreferenciasDeAvisos: async (cambios: Record<string, boolean>) =>
      (await pedir<{ preferencias: PreferenciaDeAviso[] }>('/notificaciones/preferencias', { method: 'PUT', body: { preferencias: cambios } })).preferencias,
    seguimiento: (pedidoId: string) => pedir<SeguimientoInicial>(`/pedidos/${id(pedidoId)}/seguimiento`),
    comercios: async () => (await pedir<{ comercios: Comercio[] }>('/comercios')).comercios,
    menu: async (comercioId: string) => (await pedir<{ productos: ProductoMenu[] }>(`/comercios/${id(comercioId)}/productos`)).productos,
    /** Busca en los productos de todos los comercios (Fase 17): tolera tildes y errores de tipeo. */
    buscarProductos: async (q: string) =>
      (await pedir<{ productos: ProductoEncontrado[] }>(`/productos/buscar?q=${encodeURIComponent(q)}&limite=${RESULTADOS_BUSQUEDA}`)).productos,
    /** (Fase 18) La foto de cada comercio que cargó una. */
    fotosDeComercios: async () => (await pedir<{ comercios: { comercio_id: string; foto: Foto }[] }>('/comercios/fotos')).comercios,
    horarios: async () => (await pedir<{ comercios: HorarioDeComercio[] }>('/comercios/horarios')).comercios,
    /** (Fase 20) El promedio de estrellas de cada comercio calificado. */
    calificacionesDeComercios: async () => (await pedir<{ comercios: PromedioDeComercio[] }>('/comercios/calificaciones')).comercios,
    /** (Fase 20) Una sola vez por pedido entregado. */
    calificarPedido: (pedidoId: string, cuerpo: CalificarPedido) => pedir<unknown>(`/pedidos/${id(pedidoId)}/calificacion`, { method: 'POST', body: cuerpo }),
    /** (Fase 20) La propina para el repartidor: un cobro aparte, con su propia clave de idempotencia. */
    dejarPropina: (pedidoId: string, montoCentavos: number, tokenTarjeta: string, claveIdempotencia: string) =>
      pedir<Pago>('/pagos/propinas', {
        method: 'POST',
        body: { pedido_id: pedidoId, monto_centavos: montoCentavos, token_tarjeta: tokenTarjeta },
        headers: { 'idempotency-key': claveIdempotencia },
      }),
    cotizarEnvio: (comercioId: string, destino: { lat: number; lng: number }) =>
      pedir<CotizacionEnvio>('/cotizaciones/envio', { method: 'POST', body: { comercio_id: comercioId, destino } }),
    crearPedido: (cuerpo: CrearPedido) => pedir<Pedido>('/pedidos', { method: 'POST', body: cuerpo }),
    /** (Fase 22) Cuánto descuenta un cupón en este carrito. No reserva el uso. */
    validarCupon: (codigo: string, comercioId: string, subtotalCentavos: number) =>
      pedir<CuponAplicable>('/cupones/validar', { method: 'POST', body: { codigo, comercio_id: comercioId, subtotal_centavos: subtotalCentavos } }),
    pedido: (pedidoId: string) => pedir<Pedido>(`/pedidos/${id(pedidoId)}`),
    misPedidos: (cursor?: string | null) =>
      pedir<PaginaPedidos>(`/pedidos?limite=${PEDIDOS_POR_PAGINA}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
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
