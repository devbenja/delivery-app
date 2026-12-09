// Todas las llamadas del panel de administración. Solo habla con el API Gateway (/api/...), nunca con un servicio.
// Cada ruta de abajo solo abre con la llave ADMIN (contracts/api/gateway.openapi.yaml v0.13.0, etiqueta admin).
import type { CrearCupon, Cupon } from './cupones';
import type { Sesion, Usuario } from './sesion';

export type EstadoPedido = 'CREADO' | 'PENDIENTE_PAGO' | 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';
export const EN_CURSO: EstadoPedido[] = ['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO'];

/** Un pedido (esquema Pedido de contracts/api/pedidos.openapi.yaml v0.7.0). */
export interface Pedido {
  id: string;
  cliente_id: string;
  comercio_id: string;
  estado: EstadoPedido;
  items: { producto_id: string; nombre: string; cantidad: number; precio_unitario_centavos: number }[];
  subtotal_centavos: number;
  costo_envio_centavos: number;
  total_centavos: number;
  moneda: string;
  direccion_entrega: { calle: string; referencia?: string };
  creado_en: string;
  actualizado_en: string;
}

/** Las métricas del día en Managua (MetricasDelDia, pedidos v0.7.0). */
export interface MetricasDelDia {
  fecha: string;
  moneda: string;
  creados: number;
  esperando_pago: number;
  en_curso: number;
  entregados: number;
  cancelados: number;
  cancelados_por_motivo: Record<string, number>;
  facturado_centavos: number;
  envio_centavos: number;
  ticket_promedio_centavos: number;
}

/** Un repartidor conectado (ListaConectados, despacho v0.5.0). */
export interface Conectado {
  repartidor_id: string;
  lat: number;
  lng: number;
  actualizado_en: string;
  ocupado: boolean;
  pedido_id: string | null;
}

/** Si un comercio está abierto ahora (ListaHorarios, catalogo v0.2.0). */
export interface HorarioPublico {
  comercio_id: string;
  abierto_ahora: boolean;
}

export type EstadoMensaje = 'PENDIENTE' | 'REPROCESADO' | 'DESCARTADO';
export type MotivoFalla = 'JSON_INVALIDO' | 'EVENTO_DESCONOCIDO' | 'FUERA_DE_CONTRATO' | 'REINTENTOS_AGOTADOS' | 'DESCONOCIDO';

/** Un mensaje fallido en la lista (ResumenMensajeFallido, operaciones v0.1.0). */
export interface ResumenMensaje {
  id: string;
  cola_origen: string;
  event_type: string | null;
  motivo: MotivoFalla;
  error: string | null;
  fallo_en: string;
  estado: EstadoMensaje;
}

/** El mensaje completo (MensajeFallido, operaciones v0.1.0). */
export interface MensajeFallido extends ResumenMensaje {
  event_id: string | null;
  intentos: number;
  contenido: string;
  recibido_en: string;
  resuelto_en: string | null;
  resuelto_por: string | null;
}

export interface PaginaMensajes {
  mensajes: ResumenMensaje[];
  siguiente_cursor: string | null;
  pendientes_por_cola: Record<string, number>;
}

export interface EntradaAuditoria {
  id: string;
  actor_id: string;
  accion: 'MENSAJE_REPROCESADO' | 'MENSAJE_DESCARTADO';
  objetivo: string;
  nota: string | null;
  trace_id: string | null;
  creado_en: string;
}

/** Lo que responden el login y la renovación (LoginResponse de contracts/api/usuarios.openapi.yaml v0.3.0). */
/** (Fase 21) El libro contable (pagos v0.4.0). */
export interface Asiento {
  id: string;
  tipo: 'ENTREGA' | 'PROPINA';
  pedido_id: string;
  repartidor_id: string;
  moneda: string;
  revierte_a: string | null;
  motivo: string | null;
  creado_en: string;
  movimientos: { cuenta: string; monto_centavos: number }[];
}

export interface ReporteGanancias {
  moneda: string;
  zona_horaria: string;
  desde: string;
  hasta: string;
  cuadra: boolean;
  totales: { envios_centavos: number; comisiones_centavos: number; propinas_centavos: number; a_repartidores_centavos: number };
  repartidores: { repartidor_id: string; entregas: number; envios_centavos: number; propinas_centavos: number; total_centavos: number }[];
  asientos: Asiento[];
}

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
 * Quien tiene la pulsera y sabe cambiarla (Fase 15). La renovación es de a una: si fallan cinco llamadas juntas,
 * las cinco esperan la MISMA renovación (renovar dos veces con el mismo refresh token cerraría la sesión).
 */
export interface ManejoDeSesion {
  tokenVigente(): Promise<string>;
  renovar(rechazado: string): Promise<string>;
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

const consulta = (params: Record<string, string | number | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
};

/** Las llamadas con el token del administrador. Un 401 renueva la sesión y repite la llamada una vez. */
export function crearApi(manejo: ManejoDeSesion) {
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
    metricas: (fecha?: string) => pedir<MetricasDelDia>('GET', `/api/pedidos/metricas${consulta({ fecha })}`),
    /** Los pedidos pagados que todavía no se entregaron, de toda la plataforma (los 50 más nuevos). */
    pedidosEnCurso: () => pedir<{ pedidos: Pedido[] }>('GET', `/api/pedidos${consulta({ estado: EN_CURSO.join(','), limite: 50 })}`).then((r) => r.pedidos),
    comercios: () => pedir<{ usuarios: Usuario[] }>('GET', `/api/usuarios${consulta({ rol: 'COMERCIO', limite: 500 })}`).then((r) => r.usuarios),
    horarios: () => pedir<{ comercios: HorarioPublico[] }>('GET', '/api/comercios/horarios').then((r) => r.comercios),
    conectados: () => pedir<{ repartidores: Conectado[] }>('GET', '/api/repartidores/conectados').then((r) => r.repartidores),
    mensajesFallidos: (f: { estado?: EstadoMensaje; cola?: string | null; cursor?: string | null } = {}) =>
      pedir<PaginaMensajes>('GET', `/api/operaciones/mensajes-fallidos${consulta({ estado: f.estado, cola: f.cola, cursor: f.cursor })}`),
    mensajeFallido: (id: string) => pedir<MensajeFallido>('GET', `/api/operaciones/mensajes-fallidos/${encodeURIComponent(id)}`),
    reprocesar: (id: string, nota?: string) =>
      pedir<MensajeFallido>('POST', `/api/operaciones/mensajes-fallidos/${encodeURIComponent(id)}/reprocesar`, nota ? { nota } : {}),
    descartar: (id: string, nota: string) => pedir<MensajeFallido>('POST', `/api/operaciones/mensajes-fallidos/${encodeURIComponent(id)}/descartar`, { nota }),
    auditoria: (cursor?: string | null) => pedir<{ entradas: EntradaAuditoria[]; siguiente_cursor: string | null }>('GET', `/api/operaciones/auditoria${consulta({ cursor })}`),
    cerrarTodasLasSesiones: () => pedir<void>('DELETE', '/api/usuarios/me/sesiones'),
    // Cupones (Fase 22): todos, de la plataforma y de los comercios.
    cupones: () => pedir<{ cupones: Cupon[] }>('GET', '/api/cupones').then((r) => r.cupones),
    crearCupon: (cuerpo: CrearCupon) => pedir<Cupon>('POST', '/api/cupones', cuerpo),
    desactivarCupon: (id: string) => pedir<Cupon>('POST', `/api/cupones/${encodeURIComponent(id)}/desactivar`),
    // Libro contable (Fase 21).
    reporteGanancias: (desde?: string, hasta?: string) => pedir<ReporteGanancias>('GET', `/api/ganancias/reporte${consulta({ desde, hasta })}`),
    revertirAsiento: (id: string, motivo: string) => pedir<Asiento>('POST', `/api/ganancias/asientos/${encodeURIComponent(id)}/reversa`, { motivo }),
  };
}

export type Api = ReturnType<typeof crearApi>;
