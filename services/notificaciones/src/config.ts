import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  databaseUrl: string;
  rabbitmqUrl: string;
  /** Cuántos mensajes sin confirmar puede tener a la vez el consumidor. */
  prefetch: number;
  /** Cuánto espera un mensaje en la cola de reintento (argumento x-message-ttl de esa cola). */
  reintentoMs: number;
  /** Intentos totales ante una falla transitoria antes de mandar el mensaje a la DLQ. */
  maxIntentos: number;
  /** Cada cuánto se reintenta conectar a RabbitMQ si está caído o se cortó la conexión. */
  reconexionMs: number;
  /** Puerto de la API de lectura de avisos. */
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: notificaciones verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/notificaciones/.env.example como .env');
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
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
    prefetch: Number(env.PREFETCH ?? 10),
    reintentoMs: Number(env.REINTENTO_MS ?? 5000),
    maxIntentos: Number(env.MAX_INTENTOS ?? 3),
    reconexionMs: Number(env.RECONEXION_MS ?? 2000),
    port: Number(env.PORT ?? 3004),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
  };
}
