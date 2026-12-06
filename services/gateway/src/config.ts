import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  port: number;
  usuariosUrl: string;
  pedidosUrl: string;
  catalogoUrl: string;
  notificacionesUrl: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: solo sirve para verificar tokens, no para crearlos. */
  jwtPublicKeyPem: string;
  /** Tiempo máximo de espera de un servicio antes de responder 504. */
  upstreamTimeoutMs: number;
  /** Límite de solicitudes por IP a login + registro (anti fuerza bruta). */
  limiteAuth: { maximo: number; ventanaMs: number };
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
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
    jwtPublicKeyPem,
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 10_000),
    limiteAuth: {
      maximo: Number(env.AUTH_LIMITE_MAXIMO ?? 10),
      ventanaMs: Number(env.AUTH_LIMITE_VENTANA_MS ?? 60_000),
    },
  };
}
