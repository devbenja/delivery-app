// Tests de integración del worker Outbox contra contracts/events/pedidos.asyncapi.yaml
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../src/generated/prisma/client';
import amqp, { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import request from 'supertest';
import { inject } from 'vitest';
import { contratoEventos } from '@delivery/shared';
import { esperarHasta, pedidoValido, startApp, testDb } from './support/helpers';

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
      const body = pedidoValido();
      const res = await request(app.getHttpServer()).post('/pedidos').send(body);
      expect(res.status).toBe(201);

      const msg = await mensajeDelPedido(res.body.id);
      const evento = JSON.parse(msg.content.toString());

      expect(contrato.validar('PedidoCreadoEvento', evento)).toEqual({ ok: true });
      expect(evento.event_type).toBe('pedido.creado.v1');
      expect(evento.payload).toMatchObject({
        pedido_id: res.body.id,
        cliente_id: body.cliente_id,
        total_centavos: 3300,
        items: body.items,
      });
      expect(evento.timestamp).toBe(res.body.creado_en);
    });

    it('usa las propiedades AMQP del contrato: persistente, JSON y message_id = event_id', async () => {
      const res = await request(app.getHttpServer()).post('/pedidos').send(pedidoValido());

      const msg = await mensajeDelPedido(res.body.id);
      const evento = JSON.parse(msg.content.toString());

      expect(msg.fields.exchange).toBe(EXCHANGE);
      expect(msg.fields.routingKey).toBe(ROUTING_KEY);
      expect(msg.properties.deliveryMode).toBe(2);
      expect(msg.properties.contentType).toBe('application/json');
      expect(msg.properties.messageId).toBe(evento.event_id);
    });

    it('marca el evento como publicado en la outbox después de enviarlo', async () => {
      const res = await request(app.getHttpServer()).post('/pedidos').send(pedidoValido());
      await mensajeDelPedido(res.body.id);

      const evento = await esperarHasta(async () => {
        const fila = await db.outboxEvent.findFirst({ where: { aggregateId: res.body.id } });
        return fila?.publishedAt ? fila : undefined;
      });
      expect(evento.publishedAt).toBeInstanceOf(Date);
    });

    it('propaga el trace_id recibido en el header W3C traceparent', async () => {
      const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
      const res = await request(app.getHttpServer())
        .post('/pedidos')
        .set('traceparent', `00-${traceId}-00f067aa0ba902b7-01`)
        .send(pedidoValido());

      const msg = await mensajeDelPedido(res.body.id);
      expect(JSON.parse(msg.content.toString()).trace_id).toBe(traceId);
    });
  });

  describe('con RabbitMQ caído', () => {
    it('el pedido se crea igual y el evento queda pendiente hasta que vuelva el broker', async () => {
      // Puerto donde no escucha nadie: simula RabbitMQ apagado.
      const appSinBroker = await startApp({ outboxWorkerEnabled: true, rabbitmqUrl: 'amqp://guest:guest@127.0.0.1:1' });
      let pedidoId: string;
      try {
        const res = await request(appSinBroker.getHttpServer()).post('/pedidos').send(pedidoValido());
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
