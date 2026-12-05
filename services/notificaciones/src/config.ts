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
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/notificaciones/.env.example como .env');
  }
  return {
    databaseUrl: env.DATABASE_URL,
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
    prefetch: Number(env.PREFETCH ?? 10),
    reintentoMs: Number(env.REINTENTO_MS ?? 5000),
    maxIntentos: Number(env.MAX_INTENTOS ?? 3),
    reconexionMs: Number(env.RECONEXION_MS ?? 2000),
  };
}
