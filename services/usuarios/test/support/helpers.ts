import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { inject } from 'vitest';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';
import { PrismaClient } from '../../src/generated/prisma/client';

/** Par de claves RS256 desechable: el servicio firma con la privada y los tests verifican con la pública. */
export function generarClaves() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
}

export async function startApp(overrides: Partial<AppConfig> & Pick<AppConfig, 'jwtPrivateKeyPem'>): Promise<INestApplication> {
  const app = await buildApp({
    databaseUrl: inject('databaseUrl'),
    port: 0,
    host: '127.0.0.1',
    jwtTtlSeconds: 3600,
    refreshTtlSeconds: 30 * 24 * 3600,
    ...overrides,
  });
  await app.init();
  return app;
}

/** Cliente Prisma independiente de la app, para que los tests inspeccionen la base "desde afuera". */
export function testDb(): PrismaClient {
  return new PrismaClient({ datasourceUrl: inject('databaseUrl') });
}

/** Datos de registro válidos según el contrato; cada llamada usa un email distinto para aislar los tests. */
export function registroValido(overrides: Record<string, unknown> = {}) {
  return {
    email: `benja.${randomUUID().slice(0, 8)}@example.com`,
    password: 'una-clave-larga-y-unica',
    nombre: 'Benja',
    rol: 'CLIENTE',
    ...overrides,
  };
}
