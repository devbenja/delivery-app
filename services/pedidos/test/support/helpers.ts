import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../../src/generated/prisma/client';
import request from 'supertest';
import { inject } from 'vitest';
import { JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';

function generarClaves() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
}

/** Par de claves "del servicio de usuarios" para los tests: pedidos solo recibe la pública. */
const claves = generarClaves();
/** Otro par: un token firmado con esta clave es una pulsera falsificada. */
const clavesAjenas = generarClaves();

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    port: 0,
    host: '127.0.0.1',
    outboxPollMs: 100,
    outboxWorkerEnabled: false,
    plazoPagoMs: 15 * 60 * 1000,
    barridoMs: 60_000,
    jwtPublicKeyPem: claves.publicKey,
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

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/**
 * Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios.
 * Es síncrono a propósito: así `bearer(...)` entra directo en `.set('Authorization', ...)`.
 */
export function bearer(sub: string, rol: Rol = 'CLIENTE', { falsificado = false } = {}): string {
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64url({ alg: 'RS256', typ: 'JWT' });
  const carga = base64url({ sub, rol, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora - 10, exp: ahora + 3600 });
  const firma = createSign('RSA-SHA256')
    .update(`${encabezado}.${carga}`)
    .sign(falsificado ? clavesAjenas.privateKey : claves.privateKey, 'base64url');
  return `Bearer ${encabezado}.${carga}.${firma}`;
}

/** Un pedido válido según el contrato; por defecto, de un cliente nuevo para aislar los tests. */
export function pedidoValido(clienteId: string = randomUUID()) {
  return {
    cliente_id: clienteId,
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

/** POST /pedidos autenticado como el propio cliente del pedido (el caso normal). */
export function crearPedido(app: INestApplication, body: { cliente_id?: string } & object = pedidoValido()) {
  return request(app.getHttpServer())
    .post('/pedidos')
    .set('Authorization', bearer(body.cliente_id ?? randomUUID()))
    .send(body);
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
