import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  databaseUrl: string;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave privada RS256 (PEM) con la que se firman los JWT. */
  jwtPrivateKeyPem: string;
  /** Validez del token en segundos. */
  jwtTtlSeconds: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/usuarios/.env.example como .env');
  }
  const archivoClave = path.resolve(env.JWT_PRIVATE_KEY_FILE ?? './keys/jwt-private.pem');
  let jwtPrivateKeyPem: string;
  try {
    jwtPrivateKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave privada JWT en ${archivoClave}. Genérala con: pnpm keys:generate`);
  }
  return {
    databaseUrl: env.DATABASE_URL,
    port: Number(env.PORT ?? 3002),
    host: env.HOST ?? '127.0.0.1',
    jwtPrivateKeyPem,
    jwtTtlSeconds: Number(env.JWT_TTL_SECONDS ?? 3600),
  };
}
