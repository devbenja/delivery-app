import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  databaseUrl: string;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: pagos verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
  /** Servicio de pedidos: de ahí sale el monto a cobrar (nunca del cuerpo de la solicitud). */
  pedidosUrl: string;
  pedidosTimeoutMs: number;
  /** Cuánto tarda la pasarela simulada en responder cada cobro. */
  pasarelaLatenciaMs: number;
  /** Cuánto se recuerda una Idempotency-Key con su respuesta (contrato: 24 h). */
  claveVidaMs: number;
  /** Mientras se procesa, la clave queda reservada este tiempo; si el proceso se cae, se libera sola. */
  claveBloqueoMs: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/pagos/.env.example como .env');
  }
  const archivoClave = path.resolve(env.JWT_PUBLIC_KEY_FILE ?? '../usuarios/keys/jwt-public.pem');
  let jwtPublicKeyPem: string;
  try {
    jwtPublicKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública JWT en ${archivoClave}. Genérala con "pnpm keys:generate" en services/usuarios`);
  }
  return {
    databaseUrl: env.DATABASE_URL,
    port: Number(env.PORT ?? 3006),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
    pedidosUrl: env.PEDIDOS_URL ?? 'http://127.0.0.1:3001',
    pedidosTimeoutMs: Number(env.PEDIDOS_TIMEOUT_MS ?? 3_000),
    pasarelaLatenciaMs: Number(env.PASARELA_LATENCIA_MS ?? 300),
    claveVidaMs: Number(env.CLAVE_VIDA_MS ?? 24 * 60 * 60 * 1000),
    claveBloqueoMs: Number(env.CLAVE_BLOQUEO_MS ?? 30_000),
  };
}
