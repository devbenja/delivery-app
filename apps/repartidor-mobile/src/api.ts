import type { PreferenciaDeAviso } from './push';
// Las llamadas de la app del repartidor. Solo habla con el API Gateway.
import { API_URL } from './config';
import type { MiCalificacion, MisGanancias, PropinasRecibidas } from './ganancias';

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
  entrega: Punto & { calle: string; referencia?: string };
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

/** Las llamadas con la sesión del repartidor. Un 401 renueva la sesión y repite la llamada una vez. */
export function crearApi(sesion: ManejoDeSesion | string, base = API_URL) {
  const manejo = typeof sesion === 'string' ? tokenFijo(sesion) : sesion;

  async function pedir<T>(metodo: string, ruta: string, body?: unknown, reintentar = true): Promise<T> {
    const token = await manejo.tokenVigente();
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) {
      if (!reintentar) throw new SesionVencida();
      await manejo.renovar(token);
      return pedir<T>(metodo, ruta, body, false);
    }
    if (!res.ok) throw await errorDe(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  return {
    /** Cierra todas las sesiones del repartidor, en todos sus dispositivos (usuarios v0.3.0). */
    cerrarTodasLasSesiones: () => pedir<void>('DELETE', '/usuarios/me/sesiones'),
    // Avisos al celular (Fase 19, src/push.ts): "te tocó un pedido" aunque la app esté cerrada.
    registrarDispositivo: (token: string, plataforma: 'ios' | 'android') => pedir<void>('POST', '/notificaciones/dispositivos', { token, plataforma }),
    darDeBajaDispositivo: (token: string) => pedir<void>('DELETE', `/notificaciones/dispositivos/${encodeURIComponent(token)}`),
    preferenciasDeAvisos: () => pedir<{ preferencias: PreferenciaDeAviso[] }>('GET', '/notificaciones/preferencias').then((r) => r.preferencias),
    cambiarPreferenciasDeAvisos: (cambios: Record<string, boolean>) =>
      pedir<{ preferencias: PreferenciaDeAviso[] }>('PUT', '/notificaciones/preferencias', { preferencias: cambios }).then((r) => r.preferencias),
    informarUbicacion: (punto: Punto) => pedir<void>('PUT', '/repartidores/me/ubicacion', { lat: punto.lat, lng: punto.lng }),
    /** (Fase 20) Su promedio de estrellas. */
    miCalificacion: () => pedir<MiCalificacion>('GET', '/repartidores/me/calificacion'),
    /** (Fase 20) El total y la lista de las propinas que recibió. */
    misPropinas: () => pedir<PropinasRecibidas>('GET', '/pagos/propinas/recibidas'),
    /** (Fase 21) Lo que dice el libro contable: saldo, hoy, cada día y los últimos movimientos. */
    misGanancias: (dias = 7) => pedir<MisGanancias>('GET', `/ganancias/me?dias=${dias}`),
    miAsignacion: () => pedir<{ pedido: Asignacion | null }>('GET', '/repartidores/me/asignacion').then((r) => r.pedido),
    marcarRetirado: (pedidoId: string) => pedir<void>('PUT', `/pedidos/${encodeURIComponent(pedidoId)}/retirado`),
    marcarEntregado: (pedidoId: string) => pedir<void>('PUT', `/pedidos/${encodeURIComponent(pedidoId)}/entregado`),
  };
}

export type Api = ReturnType<typeof crearApi>;
