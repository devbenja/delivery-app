// Levanta un Postgres y un RabbitMQ desechables (Testcontainers) para toda la suite y aplica las migraciones.
// Así los tests nunca tocan la base de datos de desarrollo de infra/docker-compose.yml.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer, StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    rabbitmqUrl: string;
    /** API HTTP de administración de RabbitMQ (para cortar conexiones a propósito). */
    rabbitmqHttpUrl: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let rabbit: StartedRabbitMQContainer | undefined;

export async function setup(project: TestProject) {
  [postgres, rabbit] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').start(),
    new RabbitMQContainer('rabbitmq:3.13-management-alpine').start(),
  ]);

  const databaseUrl = `${postgres.getConnectionUri()}?schema=notificaciones`;
  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  project.provide('databaseUrl', databaseUrl);
  project.provide('rabbitmqUrl', rabbit.getAmqpUrl());
  project.provide('rabbitmqHttpUrl', `http://${rabbit.getHost()}:${rabbit.getMappedPort(15672)}`);
}

export async function teardown() {
  await Promise.all([postgres?.stop(), rabbit?.stop()]);
}
