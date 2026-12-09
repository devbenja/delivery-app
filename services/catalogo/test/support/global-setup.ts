// Levanta un Postgres, un Redis y un RabbitMQ desechables (Testcontainers) para toda la suite y aplica las migraciones.
// Así los tests nunca tocan la base ni el Redis de desarrollo de infra/docker-compose.yml.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer, StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { IMAGEN_MINIO, MINIO_CLAVE, MINIO_USUARIO } from './minio';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
    rabbitmqUrl: string;
    s3Url: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;
let rabbit: StartedRabbitMQContainer | undefined;
let minio: StartedTestContainer | undefined;

export async function setup(project: TestProject) {
  [postgres, redis, rabbit, minio] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').start(),
    new RedisContainer('redis:7-alpine').start(),
    new RabbitMQContainer('rabbitmq:3.13-management-alpine').start(),
    // Fase 18: el almacenamiento de las fotos (compatible con S3).
    new GenericContainer(IMAGEN_MINIO)
      .withCommand(['server', '/data'])
      .withEnvironment({ MINIO_ROOT_USER: MINIO_USUARIO, MINIO_ROOT_PASSWORD: MINIO_CLAVE })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/minio/health/live', 9000))
      .start(),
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
  project.provide('s3Url', `http://${minio.getHost()}:${minio.getMappedPort(9000)}`);
}

export async function teardown() {
  await Promise.all([postgres?.stop(), redis?.stop(), rabbit?.stop(), minio?.stop()]);
}
