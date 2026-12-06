// Paso 3 de la saga (contracts/events/pagos.asyncapi.yaml): un pago aprobado se anuncia (pago.aprobado.v1)
// y, si el pedido se cancela, el dinero vuelve (REEMBOLSADO). Nunca queda cobrado un pedido cancelado.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, contratoApi, contratoEventos, esperarQue } from '@delivery/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import type { PasarelaSimulada } from '../src/pasarela/pasarela';
import { bearer, nuevaClave, nuevoCliente, pagar, PedidosFalso, startApp, testDb } from './support/helpers';

const eventos = contratoEventos('pagos.asyncapi.yaml');
const api = contratoApi('pagos.openapi.yaml');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Saga del pedido: cobrar y reembolsar', () => {
  const db: PrismaClient = testDb();
  let pedidos: PedidosFalso;
  let bus: BusDePrueba;

  beforeAll(async () => {
    pedidos = await new PedidosFalso().iniciar();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pago.aprobado.v1');
  });

  afterAll(async () => {
    await bus?.cerrar();
    await pedidos?.detener();
    await db.$disconnect();
  });

  const cancelado = (p: { id: string; cliente_id: string; comercio_id: string }, motivo = 'CANCELADO_POR_CLIENTE') =>
    bus.publicar('pedido.cancelado.v1', {
      pedido_id: p.id,
      cliente_id: p.cliente_id,
      comercio_id: p.comercio_id,
      motivo,
      cancelado_en: new Date().toISOString(),
    });

  const estadoDelPago = async (id: string) => (await db.pago.findUniqueOrThrow({ where: { id } })).estado;

  describe('con una pasarela rápida', () => {
    let app: INestApplication;
    let pasarela: PasarelaSimulada;

    beforeAll(async () => {
      ({ app, pasarela } = await startApp(pedidos.url));
    });
    afterAll(() => app?.close());

    it('un pago aprobado publica pago.aprobado.v1 (cumple el contrato) con el monto del pedido', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);

      const evento = await bus.esperar((e) => e.payload.pedido_id === pedido.id);
      expect(eventos.validar('PagoAprobadoEvento', evento)).toEqual({ ok: true });
      expect(evento.payload).toEqual({ pago_id: res.body.id, pedido_id: pedido.id, cliente_id: cliente, monto_centavos: 145050, moneda: 'NIO' });
    });

    it('pago.aprobado.v1 sigue el recorrido de la solicitud de pago: mismo trace id en el sobre y en el header (docs/adr/005)', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const traceId = 'abcdef0123456789abcdef0123456789';

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' })
        .set('traceparent', `00-${traceId}-3333333333333333-01`)
        .expect(201);

      expect(res.headers['x-trace-id']).toBe(traceId);
      const evento = await bus.esperar((e) => e.payload.pedido_id === pedido.id);
      expect(evento.trace_id).toBe(traceId);
      expect(String(bus.headersDe(evento).traceparent)).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
      // La consulta a pedidos también lleva el número de guía (un tramo hijo de la solicitud de pago).
      const consulta = pedidos.llamadas.find((l) => l.url === `/pedidos/${pedido.id}`);
      expect(consulta?.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
      expect(consulta?.traceparent).not.toContain('3333333333333333');
    });

    it('un pago rechazado no publica nada: el pedido sigue esperando otra tarjeta', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_fondos_insuficientes' }).expect(201);
      await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_mastercard_aprobada' }).expect(201);

      await bus.esperar((e) => e.payload.pedido_id === pedido.id);
      await dormir(400);
      expect(bus.delPedido(pedido.id)).toHaveLength(1);
    });

    it('compensación: pedido.cancelado.v1 reembolsa el pago aprobado (una vez, aunque el evento se repita)', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const { body: pago } = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);

      const sobre = await cancelado(pedido);
      await bus.publicar('pedido.cancelado.v1', sobre.payload, sobre);

      await esperarQue(async () => (await estadoDelPago(pago.id)) === 'REEMBOLSADO', 5_000, 'el reembolso');
      await dormir(300);
      expect(pasarela.reembolsos.filter((r) => r === pago.id)).toHaveLength(1);
      const visto = await request(app.getHttpServer()).get(`/pagos/${pago.id}`).set('Authorization', bearer(cliente)).expect(200);
      expect(visto.body.estado).toBe('REEMBOLSADO');
      expect(api.validar('Pago', visto.body)).toEqual({ ok: true });
    });

    it('Fase 11: el comercio rechaza un pedido ya pagado (RECHAZADO_POR_COMERCIO) → el cliente recibe su dinero', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const { body: pago } = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      expect(pago.estado).toBe('APROBADO');

      await cancelado(pedido, 'RECHAZADO_POR_COMERCIO');

      await esperarQue(async () => (await estadoDelPago(pago.id)) === 'REEMBOLSADO', 5_000, 'el reembolso');
      expect(pasarela.reembolsos.filter((r) => r === pago.id)).toHaveLength(1);
    });

    it('después de la cancelación, pagar ese pedido → 409 aunque pedidos todavía no lo muestre cancelado', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      await cancelado(pedido);
      await esperarQue(async () => (await db.pedidoCancelado.count({ where: { pedidoId: pedido.id } })) === 1, 5_000, 'la cancelación registrada');

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' });

      expect(res.status).toBe(409);
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(0);
    });

    it('cancelar un pedido sin pagos no reembolsa nada', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const { body: rechazado } = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_tarjeta_vencida' }).expect(201);

      await cancelado(pedido);
      await esperarQue(async () => (await db.pedidoCancelado.count({ where: { pedidoId: pedido.id } })) === 1, 5_000, 'la cancelación registrada');
      await dormir(300);

      expect(await estadoDelPago(rechazado.id)).toBe('RECHAZADO');
      expect(pasarela.reembolsos).not.toContain(rechazado.id);
    });
  });

  describe('con una pasarela lenta (la cancelación llega MIENTRAS se cobra)', () => {
    let app: INestApplication;
    let pasarela: PasarelaSimulada;

    beforeAll(async () => {
      ({ app, pasarela } = await startApp(pedidos.url, { pasarelaLatenciaMs: 600 }));
    });
    afterAll(() => app?.close());

    it('el cobro termina aprobado, pero el dinero vuelve igual: queda REEMBOLSADO', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const cobro = pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).then((r) => r);
      await esperarQue(async () => (await db.pago.count({ where: { pedidoId: pedido.id, estado: 'PENDIENTE' } })) === 1, 3_000, 'el pago en curso');
      await cancelado(pedido);
      await esperarQue(async () => (await db.pedidoCancelado.count({ where: { pedidoId: pedido.id } })) === 1, 3_000, 'la cancelación registrada');
      const res = await cobro;

      expect(res.status).toBe(201);
      await esperarQue(async () => (await estadoDelPago(res.body.id)) === 'REEMBOLSADO', 5_000, 'el reembolso');
      expect(pasarela.reembolsos).toContain(res.body.id);
    });
  });

  it('nadie más ve un pago reembolsado ajeno (sigue siendo 404)', async () => {
    const { app } = await startApp(pedidos.url);
    try {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const { body: pago } = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      await cancelado(pedido);
      await esperarQue(async () => (await estadoDelPago(pago.id)) === 'REEMBOLSADO', 5_000, 'el reembolso');

      await request(app.getHttpServer()).get(`/pagos/${pago.id}`).set('Authorization', bearer(randomUUID())).expect(404);
    } finally {
      await app.close();
    }
  });
});
