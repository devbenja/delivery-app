import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validarEntorno } from '@delivery/shared';

/** Las cinco DLQ de la plataforma (contracts/events/operaciones.asyncapi.yaml). */
export const COLAS_DLQ_POR_DEFECTO = [
  'catalogo.pedidos.dlq',
  'pedidos.saga.dlq',
  'pagos.pedidos.dlq',
  'notificaciones.pedidos.dlq',
  'despacho.pedidos.dlq',
];

export interface AppConfig {
  databaseUrl: string;
  rabbitmqUrl: string;
  /** Las DLQ que recoge. Cada una se llama `<cola de origen>.dlq`. */
  colasDlq: string[];
  /** Cuántos mensajes sin confirmar puede tener a la vez cada DLQ. */
  prefetch: number;
  /** Cada cuánto se reintenta conectar a RabbitMQ si está caído o se cortó la conexión. */
  reconexionMs: number;
  /** Puerto de la API de la torre de control. */
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: operaciones verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('operaciones', env, ['DATABASE_URL', 'RABBITMQ_URL', 'JWT_PUBLIC_KEY_FILE']);
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/operaciones/.env.example como .env');
  }
  const archivoClave = path.resolve(env.JWT_PUBLIC_KEY_FILE ?? '../usuarios/keys/jwt-public.pem');
  let jwtPublicKeyPem: string;
  try {
    jwtPublicKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública JWT en ${archivoClave}. Genérala con "pnpm keys:generate" en services/usuarios`);
  }
  const colasDlq = (env.COLAS_DLQ ?? COLAS_DLQ_POR_DEFECTO.join(','))
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  const malas = colasDlq.filter((c) => !/^[a-z0-9.-]+\.dlq$/.test(c));
  if (malas.length) throw new Error(`COLAS_DLQ: cada cola debe terminar en ".dlq" (${malas.join(', ')})`);
  return {
    databaseUrl: env.DATABASE_URL,
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    colasDlq,
    prefetch: Number(env.PREFETCH ?? 10),
    reconexionMs: Number(env.RECONEXION_MS ?? 2000),
    port: Number(env.PORT ?? 3007),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
  };
}
