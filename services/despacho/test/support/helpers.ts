import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import amqp, { ChannelModel, ConfirmChannel, GetMessage } from 'amqplib';
import Redis from 'ioredis';
import { inject } from 'vitest';
import { ConsumidorEventos, contratoEventos, JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';

// Nombres tomados del contrato (contracts/events/despacho.asyncapi.yaml v0.3.0), no del código.
export const EXCHANGE = 'delivery.events';
export const ROUTING_KEY = 'pedido.confirmado.v1';
export const COLA_DLQ = 'despacho.pedidos.dlq';
export const canalSeguimiento = (pedidoId: string) => `despacho:seguimiento:${pedidoId}`;

// Puntos reales de Buenos Aires: el Obelisco y otros a distancia conocida (1° de latitud ≈ 111 km).
export const OBELISCO = { lat: -34.6037, lng: -58.3816 };
export const A_300_M = { lat: -34.6064, lng: -58.3816 };
export const A_1200_M = { lat: -34.6145, lng: -58.3816 };
export const A_8_KM = { lat: -34.6757, lng: -58.3816 };

const generarClaves = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
/** Las claves "del servicio de usuarios": despacho solo recibe la pública. */
const claves = generarClaves();
/** Las claves con que despacho firma las cotizaciones de envío (los tests verifican con la pública). */
export const clavesCotizacion = generarClaves();

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    redisUrl: inject('redisUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    port: 0,
    host: '127.0.0.1',
    jwtPublicKeyPem: claves.publicKey,
    cotizacionPrivateKeyPem: clavesCotizacion.privateKey,
    // Nadie escucha aquí: sin OSRM, la ETA se estima. Los tests de ETA pasan su OSRM falso.
    osrmUrl: 'http://127.0.0.1:9',
    osrmTimeoutMs: 300,
    osrmPausaMs: 30_000,
    actividadMs: 60_000,
    revisionAbandonosMs: 15_000,
    radioAsignacionM: 5_000,
    prefetch: 10,
    reintentoMs: 400,
    maxIntentos: 3,
    reconexionMs: 200,
    outboxPollMs: 100,
    outboxHabilitada: true,
    ...overrides,
  };
}

/** Arranca el servicio y espera a que el consumidor esté escuchando su cola. */
export async function startApp(overrides: Partial<AppConfig> = {}): Promise<INestApplication> {
  const app = await buildApp(testConfig(overrides));
  await app.init();
  await app.get(ConsumidorEventos).listo();
  return app;
}

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios. */
export function bearer(sub: string, rol: Rol): string {
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64url({ alg: 'RS256', typ: 'JWT' });
  const carga = base64url({ sub, rol, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora - 10, exp: ahora + 3600 });
  const firma = createSign('RSA-SHA256').update(`${encabezado}.${carga}`).sign(claves.privateKey, 'base64url');
  return `Bearer ${encabezado}.${carga}.${firma}`;
}

const contratoPedidos = contratoEventos('pedidos.asyncapi.yaml');

/** Un `pedido.confirmado.v1` como lo publica el servicio de pedidos (se valida contra su contrato). */
export function eventoPedidoConfirmado(entrega = OBELISCO, { comercioId = randomUUID(), clienteId = randomUUID() } = {}) {
  const evento = {
    event_id: randomUUID(),
    trace_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    event_type: 'pedido.confirmado.v1',
    payload: {
      pedido_id: randomUUID(),
      cliente_id: clienteId,
      comercio_id: comercioId,
      items: [{ producto_id: randomUUID(), nombre: 'Pizza muzzarella', cantidad: 1, precio_unitario_centavos: 1250 }],
      total_centavos: 1250,
      moneda: 'ARS',
      direccion_entrega: { calle: 'Av. Corrientes 1234', ...entrega },
      creado_en: new Date().toISOString(),
      confirmado_en: new Date().toISOString(),
    },
  };
  const validacion = contratoPedidos.validar('PedidoConfirmadoEvento', evento);
  if (!validacion.ok) throw new Error(`El evento de prueba no cumple el contrato: ${JSON.stringify(validacion.errores)}`);
  return evento;
}

/** Un `pedido.listo.v1` del mismo pedido (el comercio terminó de prepararlo). */
export function eventoPedidoListo(confirmado: ReturnType<typeof eventoPedidoConfirmado>) {
  const p = confirmado.payload;
  return validado('PedidoListoEvento', {
    event_id: randomUUID(),
    trace_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    event_type: 'pedido.listo.v1',
    payload: { pedido_id: p.pedido_id, cliente_id: p.cliente_id, comercio_id: p.comercio_id, listo_en: new Date().toISOString() },
  });
}

/** Un `pedido.cancelado.v1` del mismo pedido (por defecto, el comercio lo rechazó ya pagado). */
export function eventoPedidoCancelado(confirmado: ReturnType<typeof eventoPedidoConfirmado>, motivo = 'RECHAZADO_POR_COMERCIO') {
  const p = confirmado.payload;
  return validado('PedidoCanceladoEvento', {
    event_id: randomUUID(),
    trace_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    event_type: 'pedido.cancelado.v1',
    payload: { pedido_id: p.pedido_id, cliente_id: p.cliente_id, comercio_id: p.comercio_id, motivo, cancelado_en: new Date().toISOString() },
  });
}

/** (Fase 20) Un `pedido.calificado.v1`: el cliente calificó al repartidor. Sin validar, para probar los fuera de contrato. */
export function eventoPedidoCalificado(repartidorId: string, estrellas: number, pedidoId: string = randomUUID()) {
  return {
    event_id: randomUUID(),
    trace_id: randomBytes(16).toString('hex'),
    timestamp: new Date().toISOString(),
    event_type: 'pedido.calificado.v1',
    payload: {
      pedido_id: pedidoId,
      comercio_id: randomUUID(),
      repartidor_id: repartidorId,
      estrellas_comercio: 5,
      estrellas_repartidor: estrellas,
      calificado_en: new Date().toISOString(),
    },
  };
}

function validado<T extends object>(esquema: string, evento: T): T {
  const validacion = contratoPedidos.validar(esquema, evento);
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

/** Publica con la routing key = `event_type` del evento (o `pedido.confirmado.v1` si no la tiene). */
export async function publicar(canal: ConfirmChannel, contenido: object | Buffer, messageId: string = randomUUID(), headers: Record<string, string> = {}) {
  const cuerpo = Buffer.isBuffer(contenido) ? contenido : Buffer.from(JSON.stringify(contenido));
  const tipo = !Buffer.isBuffer(contenido) && 'event_type' in contenido ? String(contenido.event_type) : ROUTING_KEY;
  canal.publish(EXCHANGE, tipo, cuerpo, { persistent: true, contentType: 'application/json', messageId, type: tipo, headers });
  await canal.waitForConfirms();
  return messageId;
}

export async function buscarEnDlq(canal: ConfirmChannel, messageId: string, timeoutMs = 10_000): Promise<GetMessage | undefined> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const msg = await canal.get(COLA_DLQ, { noAck: true });
    if (msg && msg.properties.messageId === messageId) return msg;
    if (!msg) await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
}

/** Cliente Redis independiente del servicio, para limpiar entre tests y escuchar el Pub/Sub. */
export function testRedis(): Redis {
  return new Redis(inject('redisUrl'));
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

/**
 * Un OSRM de mentira: responde como `GET /route/v1/driving/{lng,lat;lng,lat}` y anota cada consulta.
 * Se puede poner a fallar (500) o a demorar, para probar el plan B de la ETA.
 */
export class OsrmFalso {
  readonly consultas: string[] = [];
  modo: 'ok' | 'error' | 'lento' = 'ok';
  ruta = { distance: 1834.6, duration: 412.3 };
  private server!: Server;
  url = '';

  async iniciar(): Promise<this> {
    this.server = createServer((req, res) => {
      this.consultas.push(req.url!);
      if (this.modo === 'error') {
        res.writeHead(500).end('{"code":"Error"}');
        return;
      }
      const responder = () => {
        if (res.destroyed) return;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'Ok', routes: [this.ruta], waypoints: [] }));
      };
      if (this.modo === 'lento') setTimeout(responder, 2_000);
      else responder();
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async detener() {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}
