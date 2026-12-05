import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../../src/generated/prisma/client';
import { inject } from 'vitest';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    port: 0,
    outboxPollMs: 100,
    outboxWorkerEnabled: false,
    ...overrides,
  };
}

export async function startApp(overrides: Partial<AppConfig> = {}): Promise<INestApplication> {
  const app = await buildApp(testConfig(overrides));
  await app.init();
  return app;
}

/** Cliente Prisma independiente de la app, para que los tests inspeccionen la base "desde afuera". */
export function testDb(): PrismaClient {
  return new PrismaClient({ datasourceUrl: inject('databaseUrl') });
}

/** Un pedido válido según el contrato; cada llamada usa un cliente distinto para aislar los tests. */
export function pedidoValido() {
  return {
    cliente_id: randomUUID(),
    comercio_id: randomUUID(),
    moneda: 'ARS',
    items: [
      { producto_id: randomUUID(), nombre: 'Pizza muzzarella', cantidad: 2, precio_unitario_centavos: 1250 },
      { producto_id: randomUUID(), nombre: 'Gaseosa 1.5L', cantidad: 1, precio_unitario_centavos: 800 },
    ],
    direccion_entrega: { calle: 'Av. Siempre Viva 742', referencia: 'Portón verde', lat: -34.6037, lng: -58.3816 },
    notas: 'Sin cebolla',
  };
}

/** Reintenta `fn` hasta que devuelva algo distinto de undefined o se agote el tiempo. */
export async function esperarHasta<T>(fn: () => Promise<T | undefined> | T | undefined, timeoutMs = 10_000): Promise<T> {
  const limite = Date.now() + timeoutMs;
  for (;;) {
    const valor = await fn();
    if (valor !== undefined) return valor;
    if (Date.now() > limite) throw new Error(`esperarHasta: no se cumplió la condición en ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
