// Calificaciones (contracts/api/pedidos.openapi.yaml v0.8.0 y contracts/events/pedidos.asyncapi.yaml v0.7.0,
// docs/adr/016-calificaciones-y-propinas.md): el cliente califica una sola vez cada pedido entregado y pedidos
// publica pedido.calificado.v1 para que catálogo y despacho actualicen los promedios.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, ConsumidorEventos, contratoApi, contratoEventos, esperarQue } from '@delivery/shared';
import { bearer, crearPedidoOk, startApp, testDb } from './support/helpers';

const api = contratoApi('pedidos.openapi.yaml');
const eventos = contratoEventos('pedidos.asyncapi.yaml');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Pedido = {
  id: string;
  cliente_id: string;
  comercio_id: string;
  total_centavos: number;
  moneda: string;
  estado: string;
  repartidor_id?: string | null;
  entregado_en?: string | null;
  calificacion?: { comercio: number; repartidor: number; creada_en: string } | null;
};

// Hace una hora, no una fecha fija: solo se puede calificar durante 7 días y el test dejaría de pasar al vencerse.
const ENTREGADO_EN = new Date(Date.now() - 3_600_000).toISOString();

const CALIFICACION = { comercio: { estrellas: 5, comentario: 'Riquísimo el vigorón' }, repartidor: { estrellas: 4 } };

describe('Calificaciones de pedidos entregados (v0.8.0)', () => {
  let app: INestApplication;
  let bus: BusDePrueba;
  const db = testDb();

  beforeAll(async () => {
    app = await startApp({ outboxWorkerEnabled: true });
    await app.get(ConsumidorEventos).listo();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.calificado.v1');
  });

  afterAll(async () => {
    await bus?.cerrar();
    await app?.close();
    await db.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const ver = async (p: Pedido) => (await http().get(`/pedidos/${p.id}`).set('Authorization', bearer(p.cliente_id)).expect(200)).body as Pedido;
  const esperarEstado = (p: Pedido, estado: string) =>
    esperarQue(async () => (await ver(p)).estado === estado, 8_000, `que el pedido quede ${estado}`);
  const calificar = (p: Pedido, body: unknown = CALIFICACION, autorizacion = bearer(p.cliente_id)) =>
    http().post(`/pedidos/${p.id}/calificacion`).set('Authorization', autorizacion).send(body as object);

  /** Un pedido recorrido entero hasta ENTREGADO, con el repartidor que lo entregó. */
  async function pedidoEntregado(repartidorId = randomUUID()): Promise<Pedido & { repartidorId: string }> {
    const { body } = await crearPedidoOk(app);
    const p = body as Pedido;
    const comercio = bearer(p.comercio_id, 'COMERCIO');
    await bus.publicar('stock.reservado.v1', { pedido_id: p.id, comercio_id: p.comercio_id });
    await esperarEstado(p, 'PENDIENTE_PAGO');
    await bus.publicar('pago.aprobado.v1', { pago_id: randomUUID(), pedido_id: p.id, cliente_id: p.cliente_id, monto_centavos: p.total_centavos, moneda: p.moneda });
    await esperarEstado(p, 'CONFIRMADO');
    await http().post(`/pedidos/${p.id}/aceptar`).set('Authorization', comercio).expect(200);
    await http().post(`/pedidos/${p.id}/listo`).set('Authorization', comercio).expect(200);
    await bus.publicar('pedido.retirado.v1', { pedido_id: p.id, repartidor_id: repartidorId, retirado_en: new Date().toISOString() });
    await esperarEstado(p, 'EN_CAMINO');
    await bus.publicar('pedido.entregado.v1', { pedido_id: p.id, repartidor_id: repartidorId, entregado_en: ENTREGADO_EN });
    await esperarEstado(p, 'ENTREGADO');
    return { ...p, repartidorId };
  }

  describe('quién entregó el pedido', () => {
    it('pedido.entregado.v1 guarda repartidor_id y entregado_en; antes de calificar, calificacion es null', async () => {
      const p = await pedidoEntregado();
      const visto = await ver(p);

      expect(api.validar('Pedido', visto)).toEqual({ ok: true });
      expect(visto.repartidor_id).toBe(p.repartidorId);
      expect(visto.entregado_en).toBe(ENTREGADO_EN);
      expect(visto.calificacion).toBeNull();
    });

    it('un pedido sin entregar tiene repartidor_id y entregado_en en null', async () => {
      const { body } = await crearPedidoOk(app);
      const visto = await ver(body as Pedido);
      expect(visto.repartidor_id).toBeNull();
      expect(visto.entregado_en).toBeNull();
      expect(api.validar('Pedido', visto)).toEqual({ ok: true });
    });
  });

  describe('POST /pedidos/{id}/calificacion', () => {
    it('201: guarda la calificación, la muestra en el pedido y publica pedido.calificado.v1 (sin comentarios)', async () => {
      const p = await pedidoEntregado();

      const res = await calificar(p).expect(201);

      expect(api.validar('Calificacion', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({
        pedido_id: p.id,
        comercio_id: p.comercio_id,
        repartidor_id: p.repartidorId,
        comercio: { estrellas: 5, comentario: 'Riquísimo el vigorón' },
        repartidor: { estrellas: 4, comentario: null },
      });

      const evento = await bus.esperar((e) => e.event_type === 'pedido.calificado.v1' && e.payload.pedido_id === p.id);
      expect(eventos.validar('PedidoCalificadoEvento', evento)).toEqual({ ok: true });
      expect(evento.payload).toEqual({
        pedido_id: p.id,
        comercio_id: p.comercio_id,
        repartidor_id: p.repartidorId,
        estrellas_comercio: 5,
        estrellas_repartidor: 4,
        calificado_en: res.body.creada_en,
      });

      const visto = await ver(p);
      expect(visto.calificacion).toEqual({ comercio: 5, repartidor: 4, creada_en: res.body.creada_en });
      expect(api.validar('Pedido', visto)).toEqual({ ok: true });
    });

    it('una sola vez: la segunda → 409 y no publica otro evento', async () => {
      const p = await pedidoEntregado();
      await calificar(p).expect(201);

      const otra = await calificar(p, { comercio: { estrellas: 1 }, repartidor: { estrellas: 1 } }).expect(409);
      expect(otra.headers['content-type']).toContain('application/problem+json');

      await bus.esperar((e) => e.event_type === 'pedido.calificado.v1' && e.payload.pedido_id === p.id);
      await dormir(500);
      expect(bus.delPedido(p.id).filter((e) => e.event_type === 'pedido.calificado.v1')).toHaveLength(1);
      const guardada = (await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(p.cliente_id)).expect(200)).body;
      expect(guardada.comercio.estrellas).toBe(5);
    });

    it('dos al mismo tiempo: una gana (201) y la otra → 409', async () => {
      const p = await pedidoEntregado();
      const [a, b] = await Promise.all([calificar(p), calificar(p)]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
    });

    it('un pedido todavía sin entregar → 409', async () => {
      const { body } = await crearPedidoOk(app);
      await calificar(body as Pedido).expect(409);
    });

    it('pasados 7 días desde la entrega → 409', async () => {
      const p = await pedidoEntregado();
      await db.pedido.update({ where: { id: p.id }, data: { entregadoEn: new Date(Date.now() - 8 * 24 * 3600 * 1000) } });
      await calificar(p).expect(409);
    });

    it('un pedido ajeno o inexistente → 404', async () => {
      const p = await pedidoEntregado();
      await calificar(p, CALIFICACION, bearer(randomUUID())).expect(404);
      await calificar({ ...p, id: randomUUID() }).expect(404);
    });

    it.each(['COMERCIO', 'REPARTIDOR', 'ADMIN'] as const)('el rol %s → 403', async (rol) => {
      const p = await pedidoEntregado();
      await calificar(p, CALIFICACION, bearer(p.cliente_id, rol)).expect(403);
    });

    it.each([
      ['6 estrellas', { comercio: { estrellas: 6 }, repartidor: { estrellas: 4 } }],
      ['0 estrellas', { comercio: { estrellas: 0 }, repartidor: { estrellas: 4 } }],
      ['estrellas con decimales', { comercio: { estrellas: 4.5 }, repartidor: { estrellas: 4 } }],
      ['falta el repartidor', { comercio: { estrellas: 4 } }],
      ['un campo de más', { ...CALIFICACION, propina: 100 }],
      ['comentario de 501 caracteres', { comercio: { estrellas: 4, comentario: 'x'.repeat(501) }, repartidor: { estrellas: 4 } }],
    ])('400 si el cuerpo no cumple el contrato: %s', async (_caso, body) => {
      const p = await pedidoEntregado();
      const res = await calificar(p, body).expect(400);
      expect(res.body.errores.length).toBeGreaterThan(0);
    });

    it('un id que no es UUID → 400', async () => {
      await http().post('/pedidos/no-es-uuid/calificacion').set('Authorization', bearer(randomUUID())).send(CALIFICACION).expect(400);
    });
  });

  describe('GET /pedidos/{id}/calificacion', () => {
    it('404 mientras no se calificó; después la ven el cliente y un ADMIN', async () => {
      const p = await pedidoEntregado();
      await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(p.cliente_id)).expect(404);

      const creada = (await calificar(p).expect(201)).body;
      const delCliente = await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(p.cliente_id)).expect(200);
      const delAdmin = await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(randomUUID(), 'ADMIN')).expect(200);

      expect(delCliente.body).toEqual(creada);
      expect(delAdmin.body).toEqual(creada);
    });

    it('la de un pedido ajeno → 404; el comercio → 403', async () => {
      const p = await pedidoEntregado();
      await calificar(p).expect(201);
      await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(randomUUID())).expect(404);
      await http().get(`/pedidos/${p.id}/calificacion`).set('Authorization', bearer(p.comercio_id, 'COMERCIO')).expect(403);
    });
  });
});
