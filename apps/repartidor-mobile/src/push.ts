// Fase 19 (docs/adr/015-notificaciones-push.md): los avisos al celular. Esta parte no importa Expo, así se prueba
// en Node; lo que sí habla con Expo (permisos, token, canal de Android) está en src/push-expo.ts.

/** Lo que la app necesita de expo-notifications (se reemplaza en los tests). */
export interface Notificador {
  plataforma: 'ios' | 'android' | 'web' | string;
  /** false en un simulador o emulador: ahí Expo no entrega avisos. */
  esCelular: boolean;
  /** Android: el canal "Pedidos" (con sonido) donde llegan los avisos. */
  prepararCanal(): Promise<void>;
  /** Pide el permiso del sistema (o confirma que ya estaba). */
  pedirPermiso(): Promise<boolean>;
  /** El token de Expo Push de este celular, o null si no se puede (por ejemplo, falta el projectId de EAS). */
  obtenerToken(): Promise<string | null>;
}

/** Las llamadas al gateway que usan los avisos (crearApi las tiene). */
export interface ApiDeAvisos {
  registrarDispositivo(token: string, plataforma: 'ios' | 'android'): Promise<void>;
  darDeBajaDispositivo(token: string): Promise<void>;
}

export type EstadoAvisos = { estado: 'activos'; token: string } | { estado: 'sin-permiso' } | { estado: 'no-disponible' };

/**
 * Con la sesión abierta: pide permiso, obtiene el token y registra el celular (cada vez que se abre la app, así
 * notificaciones sabe que sigue en uso). Nunca rompe la app: si algo falla, los avisos quedan apagados.
 */
export async function activarAvisos(api: ApiDeAvisos, n: Notificador): Promise<EstadoAvisos> {
  if (!n.esCelular || (n.plataforma !== 'ios' && n.plataforma !== 'android')) return { estado: 'no-disponible' };
  try {
    await n.prepararCanal();
    if (!(await n.pedirPermiso())) return { estado: 'sin-permiso' };
    const token = await n.obtenerToken();
    if (!token) return { estado: 'no-disponible' };
    await api.registrarDispositivo(token, n.plataforma);
    return { estado: 'activos', token };
  } catch {
    return { estado: 'no-disponible' };
  }
}

/** Al cerrar sesión: este celular deja de recibir los avisos de esta cuenta. Si falla, se sale igual. */
export async function desactivarAvisos(api: ApiDeAvisos, token: string | null): Promise<void> {
  if (!token) return;
  await api.darDeBajaDispositivo(token).catch(() => undefined);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El pedido al que lleva un aviso tocado (el `data` que manda notificaciones), o null. */
export function pedidoDelAviso(data: Record<string, unknown> | undefined | null): string | null {
  const id = data?.pedido_id;
  return typeof id === 'string' && UUID.test(id) ? id : null;
}

/** Una preferencia (notificaciones v0.2.0): qué avisos suenan en el celular. */
export interface PreferenciaDeAviso {
  tipo: string;
  descripcion: string;
  activa: boolean;
}
