// Levanta un Postgres, un Redis y un RabbitMQ desechables (Testcontainers) para toda la suite y aplica las migraciones.
// Así los tests nunca tocan la base ni el Redis de desarrollo de infra/docker-compose.yml.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer, StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
    rabbitmqUrl: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;
let rabbit: StartedRabbitMQContainer | undefined;

export async function setup(project: TestProject) {
  [postgres, redis, rabbit] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').start(),
    new RedisContainer('redis:7-alpine').start(),
    new RabbitMQContainer('rabbitmq:3.13-management-alpine').start(),
  ]);

  const databaseUrl = `${postgres.getConnectionUri()}?schema=catalogo`;
  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  project.provide('databaseUrl', databaseUrl);
  project.provide('redisUrl', redis.getConnectionUrl());
  project.provide('rabbitmqUrl', rabbit.getAmqpUrl());
}

export async function teardown() {
  await Promise.all([postgres?.stop(), redis?.stop(), rabbit?.stop()]);
}
