import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validarEntorno } from '@delivery/shared';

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

  // ── Push (Fase 19, docs/adr/015-notificaciones-push.md) ──
  /** Base de la API de Expo Push (se le agrega /send y /getReceipts). */
  expoPushUrl: string;
  /** Opcional: el access token de Expo, si el proyecto exige "enhanced push security". */
  expoAccessToken: string | undefined;
  /** Cada cuánto da una vuelta el enviador. 0 = sin trabajador (los tests lo llaman a mano). */
  pushIntervaloMs: number;
  /** Cuántos mensajes por solicitud a Expo (su máximo es 100). */
  pushTanda: number;
  /** Intentos totales de un envío antes de darlo por FALLIDO. */
  pushMaxIntentos: number;
  /** La primera espera antes de reintentar; después se duplica (10 s, 20 s, 40 s…). */
  pushReintentoBaseMs: number;
  /** Cuánto esperar para pedir el recibo de un envío (Expo recomienda unos 15 minutos). */
  pushRecibosMs: number;
  /** Cuánto queda reservada una tanda para un enviador: si se cae a mitad, otro la retoma después. */
  pushReservaMs: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // En producción no valen los valores locales por defecto: si falta algo, no arranca (docs/adr/019-despliegue.md).
  validarEntorno('notificaciones', env, ['DATABASE_URL', 'RABBITMQ_URL', 'JWT_PUBLIC_KEY_FILE']);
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
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672',
    prefetch: Number(env.PREFETCH ?? 10),
    reintentoMs: Number(env.REINTENTO_MS ?? 5000),
    maxIntentos: Number(env.MAX_INTENTOS ?? 3),
    reconexionMs: Number(env.RECONEXION_MS ?? 2000),
    port: Number(env.PORT ?? 3004),
    host: env.HOST ?? '127.0.0.1',
    jwtPublicKeyPem,
    expoPushUrl: env.EXPO_PUSH_URL ?? 'https://exp.host/--/api/v2/push',
    expoAccessToken: env.EXPO_ACCESS_TOKEN || undefined,
    pushIntervaloMs: Number(env.PUSH_INTERVALO_MS ?? 2000),
    pushTanda: Math.min(100, Number(env.PUSH_TANDA ?? 100)),
    pushMaxIntentos: Number(env.PUSH_MAX_INTENTOS ?? 5),
    pushReintentoBaseMs: Number(env.PUSH_REINTENTO_BASE_MS ?? 10_000),
    pushRecibosMs: Number(env.PUSH_RECIBOS_MS ?? 15 * 60_000),
    pushReservaMs: Number(env.PUSH_RESERVA_MS ?? 60_000),
  };
}
