import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validarEntorno } from '@delivery/shared';

export interface AppConfig {
  databaseUrl: string;
  port: number;
  /** Interfaz de red donde escucha. 127.0.0.1 = solo esta máquina: desde afuera se entra por el gateway. */
  host: string;
  /** RabbitMQ: pagos publica `pago.aprobado.v1` (outbox) y escucha `pedido.cancelado.v1` para reembolsar. */
  rabbitmqUrl: string;
  /** Cada cuántos ms el trabajador revisa la outbox. */
  outboxPollMs: number;
  /** Cada cuántos ms se buscan pagos aprobados de pedidos cancelados que falte reembolsar. */
  barridoMs: number;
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
  /** (Fase 21) Qué porcentaje del costo de envío se queda la plataforma; el resto es del repartidor. */
  comisionEnvioPct: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('pagos', env, ['DATABASE_URL', 'RABBITMQ_URL', 'JWT_PUBLIC_KEY_FILE', 'PEDIDOS_URL']);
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
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1000),
    barridoMs: Number(env.BARRIDO_MS ?? 30_000),
    jwtPublicKeyPem,
    pedidosUrl: env.PEDIDOS_URL ?? 'http://127.0.0.1:3001',
    pedidosTimeoutMs: Number(env.PEDIDOS_TIMEOUT_MS ?? 3_000),
    pasarelaLatenciaMs: Number(env.PASARELA_LATENCIA_MS ?? 300),
    claveVidaMs: Number(env.CLAVE_VIDA_MS ?? 24 * 60 * 60 * 1000),
    claveBloqueoMs: Number(env.CLAVE_BLOQUEO_MS ?? 30_000),
    comisionEnvioPct: porcentaje(env.COMISION_ENVIO_PCT ?? '20'),
  };
}

function porcentaje(valor: string): number {
  const pct = Number(valor);
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new Error(`COMISION_ENVIO_PCT debe ser un entero de 0 a 100 (es "${valor}")`);
  return pct;
}
