// Levanta un Postgres desechable (Testcontainers) para toda la suite y aplica las migraciones.
// Así los tests nunca tocan la base de datos de desarrollo de infra/docker-compose.yml.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;

export async function setup(project: TestProject) {
  postgres = await new PostgreSqlContainer('postgres:16-alpine').start();

  const databaseUrl = `${postgres.getConnectionUri()}?schema=usuarios`;
  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  project.provide('databaseUrl', databaseUrl);
}

export async function teardown() {
  await postgres?.stop();
}
