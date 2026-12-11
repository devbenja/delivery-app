import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ConfigS3 } from './fotos/s3';
import { validarEntorno } from '@delivery/shared';

export interface AppConfig {
  databaseUrl: string;
  redisUrl: string;
  /** RabbitMQ: catálogo escucha los pedidos (saga) y publica si pudo reservar el stock. */
  rabbitmqUrl: string;
  /** Cada cuántos ms el trabajador revisa la outbox. */
  outboxPollMs: number;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Clave pública RS256 (PEM) del servicio de usuarios: catálogo verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
  /** Vencimiento de la copia del menú en Redis (contrato: 60 s). */
  menuTtlSegundos: number;
  /** (Fase 18) El almacenamiento de las fotos, compatible con S3 (MinIO en local). */
  s3: ConfigS3;
  /** Cada cuántos ms se borran las subidas vencidas y las fotos reemplazadas. 0 = nunca solo (tests). */
  fotosBarridoMs: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('catalogo', env, ['DATABASE_URL', 'RABBITMQ_URL', 'REDIS_URL', 'JWT_PUBLIC_KEY_FILE', 'S3_ENDPOINT', 'S3_ENDPOINT_PUBLICO', 'S3_ACCESS_KEY', 'S3_SECRET_KEY']);
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/catalogo/.env.example como .env');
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
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1000),
    port: Number(env.PORT ?? 3003),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
    menuTtlSegundos: Number(env.MENU_TTL_SEGUNDOS ?? 60),
    s3: {
      endpoint: env.S3_ENDPOINT ?? 'http://127.0.0.1:9000',
      // Lo que ven las apps: las URLs de subida y de las fotos se arman con esta dirección.
      endpointPublico: env.S3_ENDPOINT_PUBLICO ?? env.S3_ENDPOINT ?? 'http://localhost:9000',
      region: env.S3_REGION ?? 'us-east-1',
      bucket: env.S3_BUCKET ?? 'delivery-fotos',
      accessKey: env.S3_ACCESS_KEY ?? '',
      secretKey: env.S3_SECRET_KEY ?? '',
    },
    fotosBarridoMs: Number(env.FOTOS_BARRIDO_MS ?? 5 * 60_000),
  };
}
