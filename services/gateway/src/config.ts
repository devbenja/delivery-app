import { readFileSync } from 'node:fs';
import path from 'node:path';
import { esProduccion, validarEntorno } from '@delivery/shared';

export interface AppConfig {
  port: number;
  usuariosUrl: string;
  pedidosUrl: string;
  catalogoUrl: string;
  notificacionesUrl: string;
  despachoUrl: string;
  pagosUrl: string;
  operacionesUrl: string;
  /** Redis: de ahí llegan las posiciones en vivo que el WebSocket reenvía (Pub/Sub de despacho). */
  redisUrl: string;
  /** Tiempo que tiene una conexión WebSocket para autenticarse antes de que se la cierre. */
  wsAutenticacionMs: number;
  /**
   * Orígenes web que pueden llamar a la API desde el navegador (CORS). Solo hace falta para apps web
   * servidas desde otro puerto, como Expo web (:8081). Las apps nativas no pasan por CORS.
   */
  corsOrigenes: string[];
  /** Clave pública RS256 (PEM) del servicio de usuarios: solo sirve para verificar tokens, no para crearlos. */
  jwtPublicKeyPem: string;
  /** Tiempo máximo de espera de un servicio antes de responder 504. */
  upstreamTimeoutMs: number;
  /** Límite de solicitudes por IP a login + registro (anti fuerza bruta). */
  limiteAuth: { maximo: number; ventanaMs: number };
  /**
   * En qué proxies confiar para leer la IP real del cliente desde X-Forwarded-For (opción "trust proxy" de Express).
   * Sin valor (desarrollo) no se confía en nadie: la IP es la de la conexión. Detrás de nginx, todos los
   * clientes llegarían con la IP de nginx y compartirían el límite de intentos. Ej.: "loopback, uniquelocal".
   */
  confiarEnProxy?: string;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('gateway', env, ['REDIS_URL', 'JWT_PUBLIC_KEY_FILE', 'USUARIOS_URL', 'PEDIDOS_URL', 'CATALOGO_URL', 'NOTIFICACIONES_URL', 'DESPACHO_URL', 'PAGOS_URL', 'OPERACIONES_URL']);
  const archivoClave = path.resolve(env.JWT_PUBLIC_KEY_FILE ?? '../usuarios/keys/jwt-public.pem');
  let jwtPublicKeyPem: string;
  try {
    jwtPublicKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública JWT en ${archivoClave}. Genérala con "pnpm keys:generate" en services/usuarios`);
  }
  return {
    port: Number(env.PORT ?? 3000),
    usuariosUrl: env.USUARIOS_URL ?? 'http://127.0.0.1:3002',
    pedidosUrl: env.PEDIDOS_URL ?? 'http://127.0.0.1:3001',
    catalogoUrl: env.CATALOGO_URL ?? 'http://127.0.0.1:3003',
    notificacionesUrl: env.NOTIFICACIONES_URL ?? 'http://127.0.0.1:3004',
    despachoUrl: env.DESPACHO_URL ?? 'http://127.0.0.1:3005',
    pagosUrl: env.PAGOS_URL ?? 'http://127.0.0.1:3006',
    operacionesUrl: env.OPERACIONES_URL ?? 'http://127.0.0.1:3007',
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    wsAutenticacionMs: Number(env.WS_AUTENTICACION_MS ?? 5_000),
    // En producción los paneles van por el mismo origen (nginx) y las apps nativas no usan CORS: vacío por defecto.
    corsOrigenes: (env.CORS_ORIGENES ?? (esProduccion(env) ? '' : 'http://localhost:8081,http://localhost:8082'))
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    jwtPublicKeyPem,
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 10_000),
    limiteAuth: {
      maximo: Number(env.AUTH_LIMITE_MAXIMO ?? 10),
      ventanaMs: Number(env.AUTH_LIMITE_VENTANA_MS ?? 60_000),
    },
    confiarEnProxy: env.TRUST_PROXY?.trim() || undefined,
  };
}
