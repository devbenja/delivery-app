import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validarEntorno } from '@delivery/shared';

export interface AppConfig {
  redisUrl: string;
  rabbitmqUrl: string;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: despacho verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
  /** Clave PRIVADA RS256 (PEM) con que despacho firma las cotizaciones de envío. Pedidos tiene la pública. */
  cotizacionPrivateKeyPem: string;
  /** Motor de ruteo OSRM. Si no responde, la ETA se estima en línea recta. */
  osrmUrl: string;
  /** Espera máxima por OSRM antes de estimar (no se demora la respuesta por él). */
  osrmTimeoutMs: number;
  /** Después de una falla de OSRM, cuánto tiempo no se lo vuelve a consultar. */
  osrmPausaMs: number;
  /** Si un repartidor no manda su ubicación en este tiempo, se lo considera desconectado. */
  actividadMs: number;
  /** Cada cuánto se buscan pedidos ASIGNADO cuyo repartidor se desconectó, para reasignarlos. */
  revisionAbandonosMs: number;
  /** Radio de búsqueda del repartidor libre más cercano, en metros. */
  radioAsignacionM: number;
  prefetch: number;
  reintentoMs: number;
  maxIntentos: number;
  reconexionMs: number;
  /** Cada cuánto el trabajador de la outbox de Redis publica los eventos pendientes. */
  outboxPollMs: number;
  /** Apagarlo sirve para los tests (simula un servicio que se cae antes de publicar). */
  outboxHabilitada: boolean;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('despacho', env, ['REDIS_URL', 'RABBITMQ_URL', 'JWT_PUBLIC_KEY_FILE', 'COTIZACION_PRIVATE_KEY_FILE']);
  const archivoClave = path.resolve(env.JWT_PUBLIC_KEY_FILE ?? '../usuarios/keys/jwt-public.pem');
  let jwtPublicKeyPem: string;
  try {
    jwtPublicKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública JWT en ${archivoClave}. Genérala con "pnpm keys:generate" en services/usuarios`);
  }
  const archivoCotizacion = path.resolve(env.COTIZACION_PRIVATE_KEY_FILE ?? 'keys/cotizacion-private.pem');
  let cotizacionPrivateKeyPem: string;
  try {
    cotizacionPrivateKeyPem = readFileSync(archivoCotizacion, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave para firmar cotizaciones en ${archivoCotizacion}. Genérala con "pnpm keys:generate" en services/despacho`);
  }
  return {
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    port: Number(env.PORT ?? 3005),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
    cotizacionPrivateKeyPem,
    osrmUrl: env.OSRM_URL ?? 'http://127.0.0.1:5000',
    osrmTimeoutMs: Number(env.OSRM_TIMEOUT_MS ?? 800),
    osrmPausaMs: Number(env.OSRM_PAUSA_MS ?? 30_000),
    actividadMs: Number(env.ACTIVIDAD_MS ?? 60_000),
    revisionAbandonosMs: Number(env.REVISION_ABANDONOS_MS ?? 15_000),
    radioAsignacionM: Number(env.RADIO_ASIGNACION_M ?? 5_000),
    prefetch: Number(env.PREFETCH ?? 10),
    reintentoMs: Number(env.REINTENTO_MS ?? 5_000),
    maxIntentos: Number(env.MAX_INTENTOS ?? 3),
    reconexionMs: Number(env.RECONEXION_MS ?? 2_000),
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1_000),
    outboxHabilitada: env.OUTBOX_HABILITADA !== "false",
  };
}
