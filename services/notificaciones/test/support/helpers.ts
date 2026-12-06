import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel, GetMessage } from 'amqplib';
import { inject } from 'vitest';
import { contratoEventos, JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { PrismaClient } from '../../src/generated/prisma/client';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';
import { ConsumidorPedidoConfirmado } from '../../src/consumidor/pedido-confirmado.consumer';

// Nombres tomados del contrato (contracts/events/notificaciones.asyncapi.yaml), no del código:
// si el código se aparta del contrato, los tests lo detectan.
export const EXCHANGE = 'delivery.events';
export const ROUTING_KEY = 'pedido.confirmado.v1';
export const COLA = 'notificaciones.pedido-confirmado';
export const COLA_REINTENTO = 'notificaciones.pedido-confirmado.reintento';
export const COLA_DLQ = 'notificaciones.pedido-confirmado.dlq';

/** En los tests la sala de espera dura 400 ms en vez de 5 s. */
export const REINTENTO_MS_TEST = 400;

/** Par de claves "del servicio de usuarios" para los tests: notificaciones solo recibe la pública. */
const claves = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    prefetch: 10,
    reintentoMs: REINTENTO_MS_TEST,
    maxIntentos: 3,
    reconexionMs: 200,
    port: 0,
    host: '127.0.0.1',
    jwtPublicKeyPem: claves.publicKey,
    ...overrides,
  };
}

/** Arranca el servicio y espera a que el consumidor esté escuchando la cola. */
export async function startApp(overrides: Partial<AppConfig> = {}): Promise<INestApplication> {
  const app = await buildApp(testConfig(overrides));
  await app.init();
  await app.get(ConsumidorPedidoConfirmado).listo();
  return app;
}

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios. */
export function bearer(sub: string, rol: Rol = 'COMERCIO'): string {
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

const contrato = contratoEventos('pedidos.asyncapi.yaml');

/** Un `pedido.confirmado.v1` como lo publica el servicio de pedidos (se valida contra su contrato). */
export function eventoPedidoConfirmado() {
  const evento = {
    event_id: randomUUID(),
    trace_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    event_type: 'pedido.confirmado.v1',
    payload: {
      pedido_id: randomUUID(),
      cliente_id: randomUUID(),
      comercio_id: randomUUID(),
      items: [
        { producto_id: randomUUID(), nombre: 'Pizza muzzarella', cantidad: 2, precio_unitario_centavos: 1250 },
        { producto_id: randomUUID(), nombre: 'Gaseosa 1.5L', cantidad: 1, precio_unitario_centavos: 800 },
      ],
      total_centavos: 3300,
      moneda: 'NIO',
      direccion_entrega: { calle: 'Av. Siempre Viva 742', lat: -34.6037, lng: -58.3816 },
      creado_en: new Date().toISOString(),
      confirmado_en: new Date().toISOString(),
    },
  };
  const validacion = contrato.validar('PedidoConfirmadoEvento', evento);
  if (!validacion.ok) throw new Error(`El evento de prueba no cumple el contrato: ${JSON.stringify(validacion.errores)}`);
  return evento;
}

/** Conexión de prueba a RabbitMQ que actúa "como el servicio de pedidos". */
export async function conectarRabbit(): Promise<{ conexion: ChannelModel; canal: ConfirmChannel }> {
  const conexion = await amqp.connect(inject('rabbitmqUrl'));
  const canal = await conexion.createConfirmChannel();
  await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
  return { conexion, canal };
}

/** Publica como lo hace el OutboxWorker de pedidos. `contenido` puede ser un objeto o bytes crudos. */
export async function publicar(canal: ConfirmChannel, contenido: object | Buffer, messageId: string = randomUUID(), headers: Record<string, string> = {}) {
  const cuerpo = Buffer.isBuffer(contenido) ? contenido : Buffer.from(JSON.stringify(contenido));
  canal.publish(EXCHANGE, ROUTING_KEY, cuerpo, { persistent: true, contentType: 'application/json', messageId, type: ROUTING_KEY, headers });
  await canal.waitForConfirms();
  return messageId;
}

/** Busca en la DLQ el mensaje con ese `messageId`. Devuelve undefined si no aparece a tiempo. */
export async function buscarEnDlq(canal: ConfirmChannel, messageId: string, timeoutMs = 10_000): Promise<GetMessage | undefined> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const msg = await canal.get(COLA_DLQ, { noAck: true });
    if (msg && msg.properties.messageId === messageId) return msg;
    if (!msg) await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
}

/**
 * Corta desde el broker la conexión del servicio (la que se identifica como `notificaciones`),
 * como si se cayera la red o se reiniciara RabbitMQ. Devuelve cuántas conexiones cerró.
 */
export async function cortarConexionDelServicio(): Promise<number> {
  const base = inject('rabbitmqHttpUrl');
  const auth = { authorization: `Basic ${Buffer.from('guest:guest').toString('base64')}` };
  const conexiones = (await (await fetch(`${base}/api/connections`, { headers: auth })).json()) as {
    name: string;
    client_properties?: { connection_name?: string };
  }[];
  const delServicio = conexiones.filter((c) => c.client_properties?.connection_name === 'notificaciones');
  for (const c of delServicio) {
    await fetch(`${base}/api/connections/${encodeURIComponent(c.name)}`, { method: 'DELETE', headers: auth });
  }
  return delServicio.length;
}

/** Reintenta `fn` hasta que devuelva algo distinto de undefined o se agote el tiempo. */
export async function esperarHasta<T>(fn: () => Promise<T | undefined> | T | undefined, timeoutMs = 10_000): Promise<T> {
  const limite = Date.now() + timeoutMs;
  for (;;) {
    const valor = await fn();
    if (valor !== undefined) return valor;
    if (Date.now() > limite) throw new Error(`esperarHasta: no se cumplió la condición en ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
