export interface AppConfig {
  databaseUrl: string;
  rabbitmqUrl: string;
  port: number;
  /** Cada cuántos ms el worker revisa la outbox. */
  outboxPollMs: number;
  /** Permite apagar el worker (por ejemplo, en tests que solo prueban la API). */
  outboxWorkerEnabled: boolean;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL. Copia services/pedidos/.env.example como .env');
  }
  return {
    databaseUrl: env.DATABASE_URL,
    rabbitmqUrl: env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
    port: Number(env.PORT ?? 3001),
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1000),
    outboxWorkerEnabled: env.OUTBOX_WORKER_ENABLED !== 'false',
  };
}
