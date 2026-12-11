import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validarEntorno } from '@delivery/shared';

export interface AppConfig {
  databaseUrl: string;
  rabbitmqUrl: string;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** Cada cuántos ms el worker revisa la outbox. */
  outboxPollMs: number;
  /** Permite apagar el worker (por ejemplo, en tests que solo prueban la API). */
  outboxWorkerEnabled: boolean;
  /** Cuánto tiempo tiene el cliente para pagar desde que crea el pedido (después se cancela: PAGO_VENCIDO). */
  plazoPagoMs: number;
  /** Cada cuántos ms se buscan pedidos con el plazo de pago vencido. */
  barridoMs: number;
  /** Clave pública RS256 (PEM) del servicio de usuarios: pedidos verifica los tokens por su cuenta. */
  jwtPublicKeyPem: string;
  /** Clave pública RS256 (PEM) de despacho: con ella pedidos verifica las cotizaciones de envío (v0.6.0). */
  cotizacionPublicKeyPem: string;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('pedidos', env, ['DATABASE_URL', 'RABBITMQ_URL', 'JWT_PUBLIC_KEY_FILE', 'COTIZACION_PUBLIC_KEY_FILE']);
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/pedidos/.env.example como .env');
  }
  const archivoClave = path.resolve(env.JWT_PUBLIC_KEY_FILE ?? '../usuarios/keys/jwt-public.pem');
  let jwtPublicKeyPem: string;
  try {
    jwtPublicKeyPem = readFileSync(archivoClave, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública JWT en ${archivoClave}. Genérala con "pnpm keys:generate" en services/usuarios`);
  }
  const archivoCotizacion = path.resolve(env.COTIZACION_PUBLIC_KEY_FILE ?? '../despacho/keys/cotizacion-public.pem');
  let cotizacionPublicKeyPem: string;
  try {
    cotizacionPublicKeyPem = readFileSync(archivoCotizacion, 'utf8');
  } catch {
    throw new Error(`No se encontró la clave pública de cotizaciones en ${archivoCotizacion}. Genérala con "pnpm keys:generate" en services/despacho`);
  }
  return {
    databaseUrl: env.DATABASE_URL,
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    port: Number(env.PORT ?? 3001),
    host: env.HOST ?? '127.0.0.1',
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1000),
    outboxWorkerEnabled: env.OUTBOX_WORKER_ENABLED !== 'false',
    plazoPagoMs: Number(env.PLAZO_PAGO_MS ?? 15 * 60 * 1000),
    barridoMs: Number(env.BARRIDO_MS ?? 30_000),
    jwtPublicKeyPem,
    cotizacionPublicKeyPem,
  };
}
