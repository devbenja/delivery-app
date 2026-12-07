// La saga del pedido vista desde pedidos, que lleva el estado (contracts/events/pedidos.asyncapi.yaml v0.2.0,
// docs/adr/004-saga-del-pedido.md): CREADO → PENDIENTE_PAGO → CONFIRMADO, o CANCELADO con su motivo.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, ConsumidorEventos, contratoApi, contratoEventos, esperarQue } from '@delivery/shared';
import { bearer, crearPedido, crearPedidoOk, pedidoValido, startApp } from './support/helpers';

const eventos = contratoEventos('pedidos.asyncapi.yaml');
const api = contratoApi('pedidos.openapi.yaml');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Saga del pedido', () => {
  let app: INestApplication;
  let bus: BusDePrueba;

  beforeAll(async () => {
    app = await startApp({ outboxWorkerEnabled: true });
    await app.get(ConsumidorEventos).listo();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.confirmado.v1', 'pedido.cancelado.v1');
  });

  afterAll(async () => {
    await bus?.cerrar();
    await app?.close();
  });

  async function nuevoPedido(clienteId = randomUUID()) {
    const body = await pedidoValido(clienteId);
    const res = await crearPedidoOk(app, body);
    return res.body as { id: string; cliente_id: string; comercio_id: string; total_centavos: number; moneda: string; vence_pago_en: string; creado_en: string };
  }

  const verPedido = (id: string, clienteId: string) =>
    request(app.getHttpServer()).get(`/pedidos/${id}`).set('Authorization', bearer(clienteId));

  const estadoDe = async (id: string, clienteId: string) => (await verPedido(id, clienteId).expect(200)).body;

  const esperarEstado = (id: string, clienteId: string, estado: string) =>
    esperarQue(async () => (await estadoDe(id, clienteId)).estado === estado, 8_000, `que el pedido quede ${estado}`);

  const stockReservado = (p: { id: string; comercio_id: string }) => bus.publicar('stock.reservado.v1', { pedido_id: p.id, comercio_id: p.comercio_id });
  const stockRechazado = (p: { id: string; comercio_id: string }, motivo = 'SIN_STOCK') =>
    bus.publicar('stock.rechazado.v1', { pedido_id: p.id, comercio_id: p.comercio_id, motivo, producto_id: randomUUID() });
  const pagoAprobado = (p: { id: string; cliente_id: string; total_centavos: number; moneda: string }) =>
    bus.publicar('pago.aprobado.v1', { pago_id: randomUUID(), pedido_id: p.id, cliente_id: p.cliente_id, monto_centavos: p.total_centavos, moneda: p.moneda });

  const cancelar = (id: string, clienteId: string, rol: 'CLIENTE' | 'COMERCIO' = 'CLIENTE') =>
    request(app.getHttpServer()).post(`/pedidos/${id}/cancelar`).set('Authorization', bearer(clienteId, rol));

  it('el recorrido sigue por RabbitMQ: el traceparent del mensaje que llega es el padre del que sale (docs/adr/005)', async () => {
    const pedido = await nuevoPedido();
    const traceId = 'c0ffee00c0ffee00c0ffee00c0ffee00';
    const entrante = `00-${traceId}-1111111111111111-01`;

    await bus.publicar(
      'stock.rechazado.v1',
      { pedido_id: pedido.id, comercio_id: pedido.comercio_id, motivo: 'SIN_STOCK', producto_id: randomUUID() },
      { trace_id: traceId },
      { traceparent: entrante },
    );

    const cancelado = await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === pedido.id);
    expect(cancelado.trace_id).toBe(traceId);
    const saliente = String(bus.headersDe(cancelado).traceparent);
    expect(saliente).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
    expect(saliente).not.toBe(entrante);
  });

  it('un pedido nuevo nace CREADO, con plazo de pago, y la respuesta cumple el contrato v0.3.0', async () => {
    const pedido = await nuevoPedido();

    expect(pedido).toMatchObject({ estado: 'CREADO', motivo_cancelacion: null });
    expect(api.validar('Pedido', pedido)).toEqual({ ok: true });
    const plazo = Date.parse(pedido.vence_pago_en) - Date.parse(pedido.creado_en);
    expect(plazo).toBe(15 * 60 * 1000);
  });

  it('stock.reservado.v1 → PENDIENTE_PAGO (sin publicar nada)', async () => {
    const pedido = await nuevoPedido();

    await stockReservado(pedido);

    await esperarEstado(pedido.id, pedido.cliente_id, 'PENDIENTE_PAGO');
    await dormir(300);
    expect(bus.delPedido(pedido.id)).toHaveLength(0);
  });

  it('stock.rechazado.v1 → CANCELADO con el motivo de catálogo, y publica pedido.cancelado.v1 con el mismo trace_id', async () => {
    const pedido = await nuevoPedido();

    const rechazo = await stockRechazado(pedido, 'PRECIO_DISTINTO');

    const cancelado = await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === pedido.id);
    expect(eventos.validar('PedidoCanceladoEvento', cancelado)).toEqual({ ok: true });
    expect(cancelado.trace_id).toBe(rechazo.trace_id);
    expect(cancelado.payload).toMatchObject({ cliente_id: pedido.cliente_id, comercio_id: pedido.comercio_id, motivo: 'PRECIO_DISTINTO' });
    expect(await estadoDe(pedido.id, pedido.cliente_id)).toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'PRECIO_DISTINTO' });
  });

  it('v0.6.0: un comercio cerrado → CANCELADO con COMERCIO_CERRADO (catálogo no dice qué producto: producto_id null)', async () => {
    const pedido = await nuevoPedido();

    await bus.publicar('stock.rechazado.v1', { pedido_id: pedido.id, comercio_id: pedido.comercio_id, motivo: 'COMERCIO_CERRADO', producto_id: null });

    const cancelado = await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === pedido.id);
    expect(eventos.validar('PedidoCanceladoEvento', cancelado)).toEqual({ ok: true });
    expect(cancelado.payload.motivo).toBe('COMERCIO_CERRADO');
    expect(await estadoDe(pedido.id, pedido.cliente_id)).toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'COMERCIO_CERRADO' });
  });

  it('pago.aprobado.v1 sobre PENDIENTE_PAGO → CONFIRMADO, y publica pedido.confirmado.v1 con todos los datos del pedido', async () => {
    const pedido = await nuevoPedido();
    await stockReservado(pedido);
    await esperarEstado(pedido.id, pedido.cliente_id, 'PENDIENTE_PAGO');

    await pagoAprobado(pedido);

    const confirmado = await bus.esperar((e) => e.event_type === 'pedido.confirmado.v1' && e.payload.pedido_id === pedido.id);
    expect(eventos.validar('PedidoConfirmadoEvento', confirmado)).toEqual({ ok: true });
    expect(confirmado.payload).toMatchObject({
      cliente_id: pedido.cliente_id,
      comercio_id: pedido.comercio_id,
      subtotal_centavos: 3300,
      costo_envio_centavos: 6000,
      total_centavos: pedido.total_centavos,
      direccion_entrega: { calle: 'Av. Siempre Viva 742' },
      creado_en: pedido.creado_en,
    });
    expect(confirmado.payload.items).toHaveLength(2);
    expect(await estadoDe(pedido.id, pedido.cliente_id)).toMatchObject({ estado: 'CONFIRMADO', motivo_cancelacion: null });
  });

  it('eventos repetidos o atrasados no cambian nada: un solo pedido.confirmado.v1', async () => {
    const pedido = await nuevoPedido();
    await stockReservado(pedido);
    await esperarEstado(pedido.id, pedido.cliente_id, 'PENDIENTE_PAGO');

    const pago = await pagoAprobado(pedido);
    await bus.publicar('pago.aprobado.v1', pago.payload, pago);
    await stockReservado(pedido);
    await stockRechazado(pedido);
    await bus.esperar((e) => e.event_type === 'pedido.confirmado.v1' && e.payload.pedido_id === pedido.id);
    await dormir(800);

    expect(bus.delPedido(pedido.id).map((e) => e.event_type)).toEqual(['pedido.confirmado.v1']);
    expect((await estadoDe(pedido.id, pedido.cliente_id)).estado).toBe('CONFIRMADO');
  });

  it('un pago aprobado que llega con el pedido ya CANCELADO no lo revive (pagos lo reembolsa por su cuenta)', async () => {
    const pedido = await nuevoPedido();
    await stockReservado(pedido);
    await esperarEstado(pedido.id, pedido.cliente_id, 'PENDIENTE_PAGO');
    await cancelar(pedido.id, pedido.cliente_id).expect(200);

    await pagoAprobado(pedido);
    await dormir(800);

    expect((await estadoDe(pedido.id, pedido.cliente_id)).estado).toBe('CANCELADO');
    expect(bus.delPedido(pedido.id).map((e) => e.event_type)).toEqual(['pedido.cancelado.v1']);
  });

  describe('POST /pedidos/{id}/cancelar', () => {
    it('el cliente cancela su pedido sin pagar → 200 CANCELADO_POR_CLIENTE y pedido.cancelado.v1; repetirlo da lo mismo', async () => {
      const pedido = await nuevoPedido();
      await stockReservado(pedido);
      await esperarEstado(pedido.id, pedido.cliente_id, 'PENDIENTE_PAGO');

      const res = await cancelar(pedido.id, pedido.cliente_id).expect(200);
      const otraVez = await cancelar(pedido.id, pedido.cliente_id).expect(200);

      expect(res.body).toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'CANCELADO_POR_CLIENTE' });
      expect(api.validar('Pedido', res.body)).toEqual({ ok: true });
      expect(otraVez.body).toEqual(res.body);
      await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === pedido.id);
      await dormir(500);
      expect(bus.delPedido(pedido.id)).toHaveLength(1);
    });

    it('también se puede cancelar mientras está CREADO (todavía reservando)', async () => {
      const pedido = await nuevoPedido();

      const res = await cancelar(pedido.id, pedido.cliente_id).expect(200);

      expect(res.body.estado).toBe('CANCELADO');
    });

    it('un pedido CONFIRMADO, o cancelado por otro motivo, ya no se cancela → 409', async () => {
      const confirmado = await nuevoPedido();
      await stockReservado(confirmado);
      await esperarEstado(confirmado.id, confirmado.cliente_id, 'PENDIENTE_PAGO');
      await pagoAprobado(confirmado);
      await esperarEstado(confirmado.id, confirmado.cliente_id, 'CONFIRMADO');
      const sinStock = await nuevoPedido();
      await stockRechazado(sinStock);
      await esperarEstado(sinStock.id, sinStock.cliente_id, 'CANCELADO');

      await cancelar(confirmado.id, confirmado.cliente_id).expect(409);
      await cancelar(sinStock.id, sinStock.cliente_id).expect(409);
    });

    it('un pedido ajeno → 404 (no se revela que existe); otro rol → 403; id inválido → 400', async () => {
      const pedido = await nuevoPedido();

      await cancelar(pedido.id, randomUUID()).expect(404);
      await cancelar(pedido.id, pedido.comercio_id, 'COMERCIO').expect(403);
      await cancelar('no-es-un-uuid', pedido.cliente_id).expect(400);
      expect((await estadoDe(pedido.id, pedido.cliente_id)).estado).toBe('CREADO');
    });
  });

  it('un mensaje que no cumple el contrato va a la DLQ sin tocar ningún pedido', async () => {
    const antes = await bus.mensajesEn('pedidos.saga.dlq');

    await bus.publicar('pago.aprobado.v1', { pedido_id: 'no-es-un-uuid' });

    await esperarQue(async () => (await bus.mensajesEn('pedidos.saga.dlq')) === antes + 1, 5_000, 'el mensaje en la DLQ');
  });
});

describe('Plazo de pago', () => {
  it('si vence sin un pago aprobado, el pedido se cancela (PAGO_VENCIDO) y se publica pedido.cancelado.v1', async () => {
    const app = await startApp({ outboxWorkerEnabled: true, plazoPagoMs: 300, barridoMs: 100 });
    const bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.cancelado.v1');
    try {
      const clienteId = randomUUID();
      const { body: pedido } = await crearPedidoOk(app, await pedidoValido(clienteId));

      const cancelado = await bus.esperar((e) => e.payload.pedido_id === pedido.id, 5_000);

      expect(cancelado.payload.motivo).toBe('PAGO_VENCIDO');
      const visto = await request(app.getHttpServer()).get(`/pedidos/${pedido.id}`).set('Authorization', bearer(clienteId)).expect(200);
      expect(visto.body).toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'PAGO_VENCIDO' });
    } finally {
      await bus.cerrar();
      await app.close();
    }
  });
});
