// El ciclo de vida completo del pedido (contracts/api/pedidos.openapi.yaml v0.4.0 y
// contracts/events/pedidos.asyncapi.yaml v0.4.0): el comercio acepta, rechaza y marca listo; despacho avisa
// el retiro y la entrega.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, ConsumidorEventos, contratoApi, contratoEventos, esperarQue } from '@delivery/shared';
import { bearer, crearPedido, pedidoValido, startApp } from './support/helpers';

const eventos = contratoEventos('pedidos.asyncapi.yaml');
const eventosDespacho = contratoEventos('despacho.asyncapi.yaml');
const api = contratoApi('pedidos.openapi.yaml');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Pedido = { id: string; cliente_id: string; comercio_id: string; total_centavos: number; moneda: string; estado: string };

describe('Ciclo de vida del pedido', () => {
  let app: INestApplication;
  let bus: BusDePrueba;

  beforeAll(async () => {
    app = await startApp({ outboxWorkerEnabled: true });
    await app.get(ConsumidorEventos).listo();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.listo.v1', 'pedido.cancelado.v1');
  });

  afterAll(async () => {
    await bus?.cerrar();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const comoComercio = (p: Pedido) => bearer(p.comercio_id, 'COMERCIO');
  const ver = async (p: Pedido) => (await http().get(`/pedidos/${p.id}`).set('Authorization', bearer(p.cliente_id)).expect(200)).body as Pedido;
  const esperarEstado = (p: Pedido, estado: string) =>
    esperarQue(async () => (await ver(p)).estado === estado, 8_000, `que el pedido quede ${estado}`);

  const accion = (p: Pedido, que: 'aceptar' | 'rechazar' | 'listo', autorizacion = comoComercio(p)) =>
    http().post(`/pedidos/${p.id}/${que}`).set('Authorization', autorizacion);

  const retirado = (p: Pedido) =>
    bus.publicar('pedido.retirado.v1', { pedido_id: p.id, repartidor_id: randomUUID(), retirado_en: new Date().toISOString() });
  const entregado = (p: Pedido) =>
    bus.publicar('pedido.entregado.v1', { pedido_id: p.id, repartidor_id: randomUUID(), entregado_en: new Date().toISOString() });

  /** Un pedido pagado: CREADO → PENDIENTE_PAGO → CONFIRMADO por la saga de siempre. */
  async function pedidoConfirmado(): Promise<Pedido> {
    const { body } = await crearPedido(app, pedidoValido()).expect(201);
    const p = body as Pedido;
    await bus.publicar('stock.reservado.v1', { pedido_id: p.id, comercio_id: p.comercio_id });
    await esperarEstado(p, 'PENDIENTE_PAGO');
    await bus.publicar('pago.aprobado.v1', { pago_id: randomUUID(), pedido_id: p.id, cliente_id: p.cliente_id, monto_centavos: p.total_centavos, moneda: p.moneda });
    await esperarEstado(p, 'CONFIRMADO');
    return p;
  }

  async function pedidoListo(): Promise<Pedido> {
    const p = await pedidoConfirmado();
    await accion(p, 'aceptar').expect(200);
    await accion(p, 'listo').expect(200);
    return p;
  }

  describe('POST /pedidos/{id}/aceptar', () => {
    it('CONFIRMADO → EN_PREPARACION; repetirlo devuelve el mismo pedido (idempotente)', async () => {
      const p = await pedidoConfirmado();

      const res = await accion(p, 'aceptar').expect(200);
      const otraVez = await accion(p, 'aceptar').expect(200);

      expect(res.body.estado).toBe('EN_PREPARACION');
      expect(api.validar('Pedido', res.body)).toEqual({ ok: true });
      expect(otraVez.body).toEqual(res.body);
    });

    it('un pedido todavía sin pagar no se puede aceptar → 409 Problem Details', async () => {
      const { body: p } = await crearPedido(app, pedidoValido()).expect(201);

      const res = await accion(p, 'aceptar').expect(409);

      expect(api.validar('Problema', res.body)).toEqual({ ok: true });
      expect((await ver(p)).estado).toBe('CREADO');
    });
  });

  describe('POST /pedidos/{id}/rechazar', () => {
    it('CONFIRMADO → CANCELADO (RECHAZADO_POR_COMERCIO) y publica pedido.cancelado.v1 para que la saga compense', async () => {
      const p = await pedidoConfirmado();

      const res = await accion(p, 'rechazar').expect(200);

      expect(res.body).toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'RECHAZADO_POR_COMERCIO' });
      const cancelado = await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === p.id);
      expect(eventos.validar('PedidoCanceladoEvento', cancelado)).toEqual({ ok: true });
      expect(cancelado.payload).toMatchObject({ comercio_id: p.comercio_id, cliente_id: p.cliente_id, motivo: 'RECHAZADO_POR_COMERCIO' });
    });

    it('repetirlo devuelve el mismo pedido y no publica otro evento', async () => {
      const p = await pedidoConfirmado();

      const res = await accion(p, 'rechazar').expect(200);
      const otraVez = await accion(p, 'rechazar').expect(200);

      expect(otraVez.body).toEqual(res.body);
      await bus.esperar((e) => e.event_type === 'pedido.cancelado.v1' && e.payload.pedido_id === p.id);
      await dormir(500);
      expect(bus.delPedido(p.id)).toHaveLength(1);
    });

    it('una vez aceptado ya no se puede rechazar → 409', async () => {
      const p = await pedidoConfirmado();
      await accion(p, 'aceptar').expect(200);

      await accion(p, 'rechazar').expect(409);

      expect((await ver(p)).estado).toBe('EN_PREPARACION');
    });

    it('un pedido cancelado por el cliente no se "rechaza" encima → 409', async () => {
      const { body: p } = await crearPedido(app, pedidoValido()).expect(201);
      await http().post(`/pedidos/${p.id}/cancelar`).set('Authorization', bearer(p.cliente_id)).expect(200);

      await accion(p, 'rechazar').expect(409);
    });
  });

  describe('POST /pedidos/{id}/listo', () => {
    it('EN_PREPARACION → LISTO_PARA_RETIRO y publica pedido.listo.v1; repetirlo no publica otro', async () => {
      const p = await pedidoConfirmado();
      await accion(p, 'aceptar').expect(200);

      const res = await accion(p, 'listo').expect(200);
      await accion(p, 'listo').expect(200);

      expect(res.body.estado).toBe('LISTO_PARA_RETIRO');
      const listo = await bus.esperar((e) => e.event_type === 'pedido.listo.v1' && e.payload.pedido_id === p.id);
      expect(eventos.validar('PedidoListoEvento', listo)).toEqual({ ok: true });
      expect(listo.payload).toMatchObject({ cliente_id: p.cliente_id, comercio_id: p.comercio_id });
      await dormir(500);
      expect(bus.delPedido(p.id)).toHaveLength(1);
    });

    it('no se puede marcar listo sin aceptarlo antes (saltarse un estado) → 409', async () => {
      const p = await pedidoConfirmado();

      await accion(p, 'listo').expect(409);

      expect((await ver(p)).estado).toBe('CONFIRMADO');
    });
  });

  describe('quién puede', () => {
    it('el pedido de otro comercio → 404 (no se revela que existe); otro rol → 403; id inválido → 400', async () => {
      const p = await pedidoConfirmado();

      for (const que of ['aceptar', 'rechazar', 'listo'] as const) {
        await accion(p, que, bearer(randomUUID(), 'COMERCIO')).expect(404);
        await accion(p, que, bearer(p.cliente_id, 'CLIENTE')).expect(403);
        await accion(p, que, bearer(randomUUID(), 'REPARTIDOR')).expect(403);
      }
      await http().post('/pedidos/no-es-un-uuid/aceptar').set('Authorization', comoComercio(p)).expect(400);
      expect((await ver(p)).estado).toBe('CONFIRMADO');
    });
  });

  describe('GET /pedidos/activos', () => {
    it('el comercio ve sus pedidos pagados y sin entregar, del más viejo al más nuevo; no los de otros', async () => {
      const comercioId = randomUUID();
      const crearDe = async () => {
        const cuerpo = { ...pedidoValido(), comercio_id: comercioId };
        const { body } = await crearPedido(app, cuerpo).expect(201);
        return body as Pedido;
      };
      const sinPagar = await crearDe();
      const confirmar = async (p: Pedido) => {
        await bus.publicar('stock.reservado.v1', { pedido_id: p.id, comercio_id: p.comercio_id });
        await esperarEstado(p, 'PENDIENTE_PAGO');
        await bus.publicar('pago.aprobado.v1', { pago_id: randomUUID(), pedido_id: p.id, cliente_id: p.cliente_id, monto_centavos: p.total_centavos, moneda: p.moneda });
        await esperarEstado(p, 'CONFIRMADO');
      };
      const primero = await crearDe();
      await confirmar(primero);
      const segundo = await crearDe();
      await confirmar(segundo);
      await accion(segundo, 'aceptar').expect(200);
      const rechazado = await crearDe();
      await confirmar(rechazado);
      await accion(rechazado, 'rechazar').expect(200);

      const res = await http().get('/pedidos/activos').set('Authorization', bearer(comercioId, 'COMERCIO')).expect(200);

      expect(res.body.pedidos.map((p: Pedido) => [p.id, p.estado])).toEqual([
        [primero.id, 'CONFIRMADO'],
        [segundo.id, 'EN_PREPARACION'],
      ]);
      expect(res.body.pedidos.some((p: Pedido) => p.id === sinPagar.id)).toBe(false);
      for (const p of res.body.pedidos) expect(api.validar('Pedido', p)).toEqual({ ok: true });

      const otro = await http().get('/pedidos/activos').set('Authorization', bearer(randomUUID(), 'COMERCIO')).expect(200);
      expect(otro.body).toEqual({ pedidos: [] });
    });

    it('solo el rol COMERCIO → los demás 403', async () => {
      for (const rol of ['CLIENTE', 'REPARTIDOR', 'ADMIN'] as const) {
        await http().get('/pedidos/activos').set('Authorization', bearer(randomUUID(), rol)).expect(403);
      }
    });
  });

  describe('eventos de despacho', () => {
    it('pedido.retirado.v1 → EN_CAMINO y pedido.entregado.v1 → ENTREGADO', async () => {
      const p = await pedidoListo();

      const retiro = await retirado(p);
      expect(eventosDespacho.validar('PedidoRetiradoEvento', retiro)).toEqual({ ok: true });
      await esperarEstado(p, 'EN_CAMINO');
      await entregado(p);
      await esperarEstado(p, 'ENTREGADO');
    });

    it('si la entrega llega antes que el retiro, se reintenta y el pedido igual termina ENTREGADO', async () => {
      const p = await pedidoListo();

      await entregado(p);
      await dormir(500);
      expect((await ver(p)).estado).toBe('LISTO_PARA_RETIRO');
      await retirado(p);

      // El reintento vuelve de la sala de espera (5 s) y encuentra el pedido EN_CAMINO.
      await esperarQue(async () => (await ver(p)).estado === 'ENTREGADO', 15_000, 'que la entrega reintentada se aplique');
    });

    it('un retiro de un pedido que no existe, o repetido, no cambia nada', async () => {
      const p = await pedidoConfirmado();
      await accion(p, 'aceptar').expect(200);

      await bus.publicar('pedido.retirado.v1', { pedido_id: randomUUID(), repartidor_id: randomUUID(), retirado_en: new Date().toISOString() });
      await accion(p, 'listo').expect(200);
      await retirado(p);
      await esperarEstado(p, 'EN_CAMINO');
      await retirado(p);
      await dormir(500);

      expect((await ver(p)).estado).toBe('EN_CAMINO');
    });
  });
});
