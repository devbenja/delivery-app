import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel, GetMessage } from 'amqplib';
import { inject } from 'vitest';
import { JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { PrismaClient } from '../../src/generated/prisma/client';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';
import { RecolectorDlq } from '../../src/recolector/recolector-dlq';

// Dos colas de prueba con sus DLQ: en los tests, operaciones "es" la torre de control de un sistema chico.
export const COLA_A = 'prueba.uno';
export const COLA_B = 'prueba.dos';
export const COLAS = [COLA_A, COLA_B];

const claves = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    colasDlq: COLAS.map((c) => `${c}.dlq`),
    prefetch: 10,
    reconexionMs: 200,
    port: 0,
    host: '127.0.0.1',
    jwtPublicKeyPem: claves.publicKey,
    ...overrides,
  };
}

/** Arranca el servicio y espera a que esté escuchando todas las DLQ. */
export async function startApp(overrides: Partial<AppConfig> = {}): Promise<INestApplication> {
  const app = await buildApp(testConfig(overrides));
  await app.init();
  await app.get(RecolectorDlq).listo();
  return app;
}

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios. */
export function bearer(sub: string = randomUUID(), rol: Rol = 'ADMIN'): string {
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64url({ alg: 'RS256', typ: 'JWT' });
  const carga = base64url({ sub, rol, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora - 10, exp: ahora + 3600 });
  const firma = createSign('RSA-SHA256').update(`${encabezado}.${carga}`).sign(claves.privateKey, 'base64url');
  return `Bearer ${encabezado}.${carga}.${firma}`;
}

/** Cliente Prisma independiente del servicio, para inspeccionar la base "desde afuera". */
export function testDb(): PrismaClient {
  return new PrismaClient({ datasourceUrl: inject('databaseUrl') });
}

/** Conexión de prueba que actúa como "los dueños de las colas": las declara igual que ConsumidorEventos. */
export async function conectarRabbit(): Promise<{ conexion: ChannelModel; canal: ConfirmChannel }> {
  const conexion = await amqp.connect(inject('rabbitmqUrl'));
  const canal = await conexion.createConfirmChannel();
  for (const cola of COLAS) {
    await canal.assertQueue(`${cola}.dlq`, { durable: true });
    await canal.assertQueue(cola, { durable: true, arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': `${cola}.dlq` } });
  }
  return { conexion, canal };
}

export const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

/** Un sobre de evento cualquiera (operaciones no valida el contenido: lo guarda tal cual). */
export function sobre(eventType = 'pago.aprobado.v1') {
  return { event_id: randomUUID(), event_type: eventType, trace_id: '4bf92f3577b34da6a3ce929d0e0e4736', timestamp: new Date().toISOString(), payload: { pedido_id: randomUUID() } };
}

/** Publica en una DLQ como lo hace un consumidor de la Fase 16 (con la nota del motivo). */
export async function aLaDlq(
  canal: ConfirmChannel,
  cola: string,
  contenido: object | Buffer,
  headers: Record<string, unknown> = {
    'x-motivo': 'REINTENTOS_AGOTADOS',
    'x-error': 'connect ECONNREFUSED 127.0.0.1:5432',
    'x-cola-origen': cola,
    'x-fallo-en': new Date().toISOString(),
    'x-intentos': 3,
    traceparent: TRACEPARENT,
  },
  messageId: string = randomUUID(),
) {
  const cuerpo = Buffer.isBuffer(contenido) ? contenido : Buffer.from(JSON.stringify(contenido));
  canal.sendToQueue(`${cola}.dlq`, cuerpo, { persistent: true, contentType: 'application/json', messageId, type: 'evento', headers });
  await canal.waitForConfirms();
  return messageId;
}

/** Lee el próximo mensaje de una cola (sin consumidor: los tests son los dueños). */
export async function leerDe(canal: ConfirmChannel, cola: string, timeoutMs = 5000): Promise<GetMessage | undefined> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const msg = await canal.get(cola, { noAck: true });
    if (msg) return msg;
    await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
}

/** Reintenta `fn` hasta que devuelva algo distinto de undefined o se agote el tiempo. */
export async function esperarHasta<T>(fn: () => Promise<T | undefined | null> | T | undefined | null, timeoutMs = 10_000): Promise<T> {
  const limite = Date.now() + timeoutMs;
  for (;;) {
    const valor = await fn();
    if (valor !== undefined && valor !== null) return valor;
    if (Date.now() > limite) throw new Error(`esperarHasta: no se cumplió la condición en ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');
