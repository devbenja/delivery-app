import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { ConsumidorEventos, JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { PrismaClient } from '../../src/generated/prisma/client';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';
import { PASARELA, PasarelaSimulada } from '../../src/pasarela/pasarela';

/** Par de claves "del servicio de usuarios" para los tests: pagos solo recibe la pública. */
const claves = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios. */
export function bearer(sub: string, rol: Rol = 'CLIENTE'): string {
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64url({ alg: 'RS256', typ: 'JWT' });
  const carga = base64url({ sub, rol, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora - 10, exp: ahora + 3600 });
  const firma = createSign('RSA-SHA256').update(`${encabezado}.${carga}`).sign(claves.privateKey, 'base64url');
  return `Bearer ${encabezado}.${carga}.${firma}`;
}

export interface PedidoFalso {
  id: string;
  cliente_id: string;
  comercio_id: string;
  estado: string;
  total_centavos: number;
  /** (Fase 21) El costo de envío; pagos lo guarda al cobrar para anotar la ganancia de la entrega. */
  costo_envio_centavos?: number;
  moneda: string;
  /** (Fase 20) Quién lo entregó y cuándo; solo en los ENTREGADO. */
  repartidor_id?: string | null;
  entregado_en?: string | null;
}

/**
 * El servicio de pedidos de mentira. Como el de verdad, decide de quién es cada pedido mirando el token:
 * el dueño (o un ADMIN) lo ve; cualquier otro recibe 404.
 */
export class PedidosFalso {
  readonly pedidos = new Map<string, PedidoFalso>();
  readonly llamadas: { url: string; authorization?: string; traceparent?: string }[] = [];
  caido = false;
  private server!: Server;
  url = '';

  async iniciar(): Promise<this> {
    this.server = createServer((req, res) => {
      if (this.caido) {
        res.socket?.destroy();
        return;
      }
      this.llamadas.push({ url: req.url!, authorization: req.headers.authorization, traceparent: req.headers.traceparent as string | undefined });
      const id = /^\/pedidos\/([^/]+)$/.exec(req.url ?? '')?.[1];
      const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      let quien: { sub?: string; rol?: string } = {};
      try {
        quien = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
      } catch {
        /* sin token legible */
      }
      const pedido = id ? this.pedidos.get(id) : undefined;
      const visible = pedido && (quien.rol === 'ADMIN' || pedido.cliente_id === quien.sub);
      res.writeHead(visible ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(visible ? { ...pedido, items: [], direccion_entrega: { calle: 'Metrocentro, Managua', lat: 12.1281, lng: -86.2653 }, notas: null, creado_en: new Date().toISOString(), actualizado_en: new Date().toISOString() } : { type: 'about:blank', title: 'No encontrado', status: 404 }));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  /** Registra un pedido del cliente (por defecto C$1,450.50, en estado PENDIENTE_PAGO: listo para cobrar). */
  nuevo(clienteId: string, cambios: Partial<PedidoFalso> = {}): PedidoFalso {
    const pedido: PedidoFalso = {
      id: randomUUID(),
      cliente_id: clienteId,
      comercio_id: randomUUID(),
      estado: 'PENDIENTE_PAGO',
      total_centavos: 145050,
      costo_envio_centavos: 3000,
      moneda: 'NIO',
      ...cambios,
    };
    this.pedidos.set(pedido.id, pedido);
    return pedido;
  }

  async detener() {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

export function testConfig(pedidosUrl: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    outboxPollMs: 100,
    barridoMs: 60_000,
    port: 0,
    host: '127.0.0.1',
    jwtPublicKeyPem: claves.publicKey,
    pedidosUrl,
    pedidosTimeoutMs: 1_000,
    pasarelaLatenciaMs: 0,
    claveVidaMs: 24 * 60 * 60 * 1000,
    claveBloqueoMs: 30_000,
    comisionEnvioPct: 20,
    ...overrides,
  };
}

/** Arranca la app y devuelve también su pasarela simulada, para contar cuántas veces se cobró de verdad. */
export async function startApp(pedidosUrl: string, overrides: Partial<AppConfig> = {}) {
  const app = await buildApp(testConfig(pedidosUrl, overrides));
  await app.init();
  // Hasta que la cola esté declarada y enlazada, RabbitMQ descartaría lo que publique un test.
  await app.get(ConsumidorEventos).listo();
  return { app, pasarela: app.get<PasarelaSimulada>(PASARELA) };
}

/** Cliente Prisma independiente de la app, para inspeccionar (o tocar) la base "desde afuera". */
export function testDb(): PrismaClient {
  return new PrismaClient({ datasourceUrl: inject('databaseUrl') });
}

/** POST /pagos como el cliente `clienteId`, con la Idempotency-Key `clave`. */
export function pagar(app: INestApplication, clienteId: string, clave: string | undefined, body: object, rol: Rol = 'CLIENTE') {
  const req = request(app.getHttpServer()).post('/pagos').set('Authorization', bearer(clienteId, rol));
  if (clave !== undefined) req.set('Idempotency-Key', clave);
  return req.send(body);
}

/** POST /pagos/propinas (Fase 20) como el cliente `clienteId`, con la Idempotency-Key `clave`. */
export function dejarPropina(app: INestApplication, clienteId: string, clave: string | undefined, body: object, rol: Rol = 'CLIENTE') {
  const req = request(app.getHttpServer()).post('/pagos/propinas').set('Authorization', bearer(clienteId, rol));
  if (clave !== undefined) req.set('Idempotency-Key', clave);
  return req.send(body);
}

export const nuevoCliente = () => randomUUID();
export const nuevaClave = () => randomUUID();
