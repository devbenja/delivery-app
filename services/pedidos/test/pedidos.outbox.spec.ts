// Tests de integración del worker Outbox contra contracts/events/pedidos.asyncapi.yaml
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../src/generated/prisma/client';
import amqp, { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { inject } from 'vitest';
import { contratoEventos } from '@delivery/shared';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { bearer, crearPedido, esperarHasta, pedidoValido, startApp, testDb } from './support/helpers';

const EXCHANGE = 'delivery.events';
const ROUTING_KEY = 'pedido.creado.v1';

describe('Worker Outbox → RabbitMQ', () => {
  let db: PrismaClient;
  let conexion: ChannelModel;
  let canal: Channel;
  const recibidos: ConsumeMessage[] = [];
  const contrato = contratoEventos('pedidos.asyncapi.yaml');

  beforeAll(async () => {
    db = testDb();
    // Un "consumidor espía": su propia cola temporal enlazada al exchange, como haría notificaciones.
    conexion = await amqp.connect(inject('rabbitmqUrl'));
    canal = await conexion.createChannel();
    await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
    const { queue } = await canal.assertQueue('', { exclusive: true });
    await canal.bindQueue(queue, EXCHANGE, ROUTING_KEY);
    await canal.consume(queue, (msg) => msg && recibidos.push(msg), { noAck: true });
  });

  afterAll(async () => {
    await conexion?.close();
    await db?.$disconnect();
  });

  const mensajeDelPedido = (pedidoId: string) =>
    esperarHasta(() => recibidos.find((m) => JSON.parse(m.content.toString()).payload.pedido_id === pedidoId));

  describe('con RabbitMQ disponible', () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await startApp({ outboxWorkerEnabled: true });
    });

    afterAll(async () => {
      await app?.close();
    });

    it('publica pedido.creado.v1 cumpliendo el contrato AsyncAPI', async () => {
      const body = await pedidoValido();
      const res = await crearPedido(app, body);
      expect(res.status).toBe(201);

      const msg = await mensajeDelPedido(res.body.id);
      const evento = JSON.parse(msg.content.toString());

      expect(contrato.validar('PedidoCreadoEvento', evento)).toEqual({ ok: true });
      expect(evento.event_type).toBe('pedido.creado.v1');
      expect(evento.payload).toMatchObject({
        pedido_id: res.body.id,
        cliente_id: body.cliente_id,
        subtotal_centavos: 3300,
        costo_envio_centavos: 6000,
        total_centavos: 9300,
        items: body.items,
      });
      expect(evento.timestamp).toBe(res.body.creado_en);
    });

    it('usa las propiedades AMQP del contrato: persistente, JSON y message_id = event_id', async () => {
      const res = await crearPedido(app);

      const msg = await mensajeDelPedido(res.body.id);
      const evento = JSON.parse(msg.content.toString());

      expect(msg.fields.exchange).toBe(EXCHANGE);
      expect(msg.fields.routingKey).toBe(ROUTING_KEY);
      expect(msg.properties.deliveryMode).toBe(2);
      expect(msg.properties.contentType).toBe('application/json');
      expect(msg.properties.messageId).toBe(evento.event_id);
    });

    it('marca el evento como publicado en la outbox después de enviarlo', async () => {
      const res = await crearPedido(app);
      await mensajeDelPedido(res.body.id);

      const evento = await esperarHasta(async () => {
        const fila = await db.outboxEvent.findFirst({ where: { aggregateId: res.body.id } });
        return fila?.publishedAt ? fila : undefined;
      });
      expect(evento.publishedAt).toBeInstanceOf(Date);
    });

    it('propaga el trace_id recibido en el header W3C traceparent', async () => {
      const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
      const res = await crearPedido(app, undefined, { traceparent: `00-${traceId}-00f067aa0ba902b7-01` });

      const msg = await mensajeDelPedido(res.body.id);
      expect(JSON.parse(msg.content.toString()).trace_id).toBe(traceId);
    });

    it('el número de guía viaja entero: respuesta, outbox y header traceparent del mensaje (docs/adr/005)', async () => {
      const traceId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
      const res = await crearPedido(app, undefined, { traceparent: `00-${traceId}-00f067aa0ba902b7-01` });

      // La respuesta dice con qué número buscar el recorrido.
      expect(res.headers['x-trace-id']).toBe(traceId);

      // La fila de la outbox se escribió dentro de la solicitud (después de leer el cuerpo JSON):
      // guarda el traceparent del span de esa solicitud, no el que mandó el gateway.
      const fila = await esperarHasta(() => db.outboxEvent.findFirst({ where: { aggregateId: res.body.id } }).then((f) => f ?? undefined));
      expect(fila.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
      expect(fila.traceparent).not.toContain('00f067aa0ba902b7');

      // El mensaje lleva su propio traceparent (el span que publicó), con el mismo trace id.
      const msg = await mensajeDelPedido(res.body.id);
      const header = String(msg.properties.headers?.traceparent);
      expect(header).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
      expect(header).not.toBe(fila.traceparent);
      expect(contrato.validar('CabecerasAmqp', { message_id: msg.properties.messageId, traceparent: header })).toEqual({ ok: true });
    });

    it('aunque el cuerpo llegue en pedazos (red lenta), el controlador sigue dentro del recorrido', async () => {
      // El cuerpo se lee con eventos del socket que llegan DESPUÉS del middleware de trazas: sin atarlos
      // al span, el controlador correría sin recorrido y el evento saldría con otro número.
      const traceId = '5106d0e15106d0e15106d0e15106d0e1';
      const body = await pedidoValido();
      const json = JSON.stringify(body);
      const server = app.getHttpServer();
      if (!server.listening) await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      const { port } = server.address() as AddressInfo;

      const res = await new Promise<{ status: number; body: { id: string } }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/pedidos',
            headers: {
              authorization: bearer(body.cliente_id),
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(json),
              traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
            },
          },
          (r) => {
            let texto = '';
            r.on('data', (c) => (texto += c));
            r.on('end', () => resolve({ status: r.statusCode!, body: JSON.parse(texto) }));
          },
        );
        req.on('error', reject);
        req.flushHeaders();
        const mitad = Math.floor(json.length / 2);
        setTimeout(() => req.write(json.slice(0, mitad)), 50);
        setTimeout(() => req.end(json.slice(mitad)), 120);
      });

      expect(res.status).toBe(201);
      const msg = await mensajeDelPedido(res.body.id);
      expect(JSON.parse(msg.content.toString()).trace_id).toBe(traceId);
      const fila = await db.outboxEvent.findFirstOrThrow({ where: { aggregateId: res.body.id } });
      expect(fila.traceparent).toMatch(new RegExp(`^00-${traceId}-`));
    });

    it('sin traceparent, el servicio empieza un recorrido y el evento lo continúa', async () => {
      const res = await crearPedido(app);
      const msg = await mensajeDelPedido(res.body.id);

      expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
      expect(JSON.parse(msg.content.toString()).trace_id).toBe(res.headers['x-trace-id']);
      expect(String(msg.properties.headers?.traceparent).split('-')[1]).toBe(res.headers['x-trace-id']);
    });
  });

  describe('con RabbitMQ caído', () => {
    it('el pedido se crea igual y el evento queda pendiente hasta que vuelva el broker', async () => {
      // Puerto donde no escucha nadie: simula RabbitMQ apagado.
      const appSinBroker = await startApp({ outboxWorkerEnabled: true, rabbitmqUrl: 'amqp://guest:guest@127.0.0.1:1' });
      let pedidoId: string;
      try {
        const res = await crearPedido(appSinBroker);
        expect(res.status).toBe(201);
        pedidoId = res.body.id;

        await new Promise((r) => setTimeout(r, 500)); // varios ciclos del worker fallando
        const pendiente = await db.outboxEvent.findFirst({ where: { aggregateId: pedidoId } });
        expect(pendiente?.publishedAt).toBeNull();
        expect(pendiente?.attempts).toBeGreaterThan(0);
        expect(pendiente?.lastError).toBeTruthy();
      } finally {
        await appSinBroker.close();
      }

      // "Vuelve la luz": una instancia con RabbitMQ disponible vacía la bandeja de salida.
      const appConBroker = await startApp({ outboxWorkerEnabled: true });
      try {
        const msg = await mensajeDelPedido(pedidoId);
        expect(contrato.validar('PedidoCreadoEvento', JSON.parse(msg.content.toString()))).toEqual({ ok: true });
      } finally {
        await appConBroker.close();
      }
    });
  });
});
