// Propinas (contracts/api/pagos.openapi.yaml v0.3.0, docs/adr/016-calificaciones-y-propinas.md): un cobro aparte,
// después de la entrega, con su propia Idempotency-Key y asignado al repartidor que entregó el pedido.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import type { PasarelaSimulada } from '../src/pasarela/pasarela';
import { bearer, dejarPropina, nuevaClave, nuevoCliente, pagar, PedidosFalso, startApp, testDb } from './support/helpers';

const contrato = contratoApi('pagos.openapi.yaml');
const DIA_MS = 24 * 3600 * 1000;

describe('Propinas para el repartidor (v0.3.0)', () => {
  const db = testDb();
  let pedidos: PedidosFalso;
  let app: INestApplication;
  let pasarela: PasarelaSimulada;

  beforeAll(async () => {
    pedidos = await new PedidosFalso().iniciar();
    ({ app, pasarela } = await startApp(pedidos.url));
  });

  afterAll(async () => {
    await app?.close();
    await pedidos?.detener();
    await db.$disconnect();
  });

  /** Un pedido ya entregado por `repartidor`, hace `haceMs`. */
  const entregado = (cliente: string, repartidor = randomUUID(), haceMs = 60_000) =>
    pedidos.nuevo(cliente, { estado: 'ENTREGADO', repartidor_id: repartidor, entregado_en: new Date(Date.now() - haceMs).toISOString() });
  const propina = (pedidoId: string, monto = 4000, token = 'tok_visa_aprobada') => ({ pedido_id: pedidoId, monto_centavos: monto, token_tarjeta: token });
  const recibidas = (repartidor: string) =>
    request(app.getHttpServer()).get('/pagos/propinas/recibidas').set('Authorization', bearer(repartidor, 'REPARTIDOR'));

  describe('POST /pagos/propinas', () => {
    it('201: cobra el monto elegido, queda como PROPINA del repartidor que entregó y no publica pago.aprobado.v1', async () => {
      const cliente = nuevoCliente();
      const repartidor = randomUUID();
      const pedido = entregado(cliente, repartidor);

      const res = await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id, 4000));

      expect(res.status).toBe(201);
      expect(contrato.validar('Pago', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({
        pedido_id: pedido.id,
        cliente_id: cliente,
        concepto: 'PROPINA',
        repartidor_id: repartidor,
        estado: 'APROBADO',
        monto_centavos: 4000,
        moneda: 'NIO',
      });
      expect(res.headers.location).toBe(`/pagos/${res.body.id}`);
      expect(pasarela.cargos.filter((c) => c.referencia === res.body.id)).toEqual([expect.objectContaining({ montoCentavos: 4000 })]);
      // La saga del pedido no se entera: ningún evento en la outbox de este pago.
      expect(await db.outboxEvent.count({ where: { aggregateId: res.body.id } })).toBe(0);

      const visto = await request(app.getHttpServer()).get(`/pagos/${res.body.id}`).set('Authorization', bearer(cliente)).expect(200);
      expect(visto.body).toEqual(res.body);
    });

    it('el cobro del pedido sigue diciendo concepto PEDIDO y repartidor_id null', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      expect(res.body).toMatchObject({ concepto: 'PEDIDO', repartidor_id: null });
    });

    it('la misma clave repetida devuelve la misma respuesta y cobra una sola vez', async () => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);
      const clave = nuevaClave();

      const a = await dejarPropina(app, cliente, clave, propina(pedido.id)).expect(201);
      const b = await dejarPropina(app, cliente, clave, propina(pedido.id)).expect(201);

      expect(b.body).toEqual(a.body);
      expect(b.headers['idempotent-replayed']).toBe('true');
      expect(pasarela.cargos.filter((c) => c.referencia === a.body.id)).toHaveLength(1);
    });

    it('la misma clave con otro monto → 422', async () => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);
      const clave = nuevaClave();
      await dejarPropina(app, cliente, clave, propina(pedido.id, 4000)).expect(201);
      await dejarPropina(app, cliente, clave, propina(pedido.id, 6000)).expect(422);
    });

    it('la clave de un pago no sirve para una propina (aunque sea el mismo pedido y la misma tarjeta) → 422', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      await pagar(app, cliente, clave, { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      Object.assign(pedido, { estado: 'ENTREGADO', repartidor_id: randomUUID(), entregado_en: new Date().toISOString() });

      await dejarPropina(app, cliente, clave, propina(pedido.id)).expect(422);
    });

    it('un pedido ya pagado admite su propina: son cobros distintos', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      Object.assign(pedido, { estado: 'ENTREGADO', repartidor_id: randomUUID(), entregado_en: new Date().toISOString() });

      await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id)).expect(201);
    });

    it('una sola propina por pedido: otra con otra clave → 409; una rechazada no cuenta', async () => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);

      const rechazada = await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id, 4000, 'tok_fondos_insuficientes')).expect(201);
      expect(rechazada.body).toMatchObject({ estado: 'RECHAZADO', motivo_rechazo: 'FONDOS_INSUFICIENTES' });

      await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id)).expect(201);
      const otra = await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id)).expect(409);
      expect(otra.headers['content-type']).toContain('application/problem+json');
    });

    it.each(['PENDIENTE_PAGO', 'CONFIRMADO', 'EN_CAMINO', 'CANCELADO'])('un pedido %s → 409', async (estado) => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente, { estado });
      await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id)).expect(409);
    });

    it('pasados 7 días desde la entrega → 409, y no cobra', async () => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente, randomUUID(), 8 * DIA_MS);
      const antes = pasarela.cargos.length;
      await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id)).expect(409);
      expect(pasarela.cargos.length).toBe(antes);
    });

    it('un pedido ajeno o inexistente → 404', async () => {
      const pedido = entregado(nuevoCliente());
      await dejarPropina(app, nuevoCliente(), nuevaClave(), propina(pedido.id)).expect(404);
      await dejarPropina(app, nuevoCliente(), nuevaClave(), propina(randomUUID())).expect(404);
    });

    it.each(['REPARTIDOR', 'COMERCIO', 'ADMIN'] as const)('el rol %s → 403', async (rol) => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);
      await dejarPropina(app, cliente, nuevaClave(), propina(pedido.id), rol).expect(403);
    });

    it.each([
      ['menos de C$10', { monto_centavos: 999 }],
      ['más de C$1,000', { monto_centavos: 100001 }],
      ['monto con decimales', { monto_centavos: 1500.5 }],
      ['sin token de tarjeta', { token_tarjeta: undefined }],
      ['un campo de más', { repartidor_id: randomUUID() }],
    ])('400 si el cuerpo no cumple el contrato: %s', async (_caso, cambio) => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);
      await dejarPropina(app, cliente, nuevaClave(), { ...propina(pedido.id), ...cambio }).expect(400);
    });

    it('sin Idempotency-Key → 400', async () => {
      const cliente = nuevoCliente();
      const pedido = entregado(cliente);
      await dejarPropina(app, cliente, undefined, propina(pedido.id)).expect(400);
    });
  });

  describe('GET /pagos/propinas/recibidas', () => {
    it('el repartidor ve el total y la lista de sus propinas aprobadas, de la más nueva a la más vieja', async () => {
      const repartidor = randomUUID();
      const cliente = nuevoCliente();
      const p1 = entregado(cliente, repartidor);
      const p2 = entregado(cliente, repartidor);
      const p3 = entregado(cliente, repartidor);
      const ajena = entregado(cliente);
      await dejarPropina(app, cliente, nuevaClave(), propina(p1.id, 2000)).expect(201);
      await dejarPropina(app, cliente, nuevaClave(), propina(p2.id, 5000)).expect(201);
      await dejarPropina(app, cliente, nuevaClave(), propina(p3.id, 3000, 'tok_tarjeta_vencida')).expect(201);
      await dejarPropina(app, cliente, nuevaClave(), propina(ajena.id, 9000)).expect(201);

      const res = await recibidas(repartidor).expect(200);

      expect(contrato.validar('PropinasRecibidas', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ moneda: 'NIO', total_centavos: 7000, cantidad: 2 });
      expect(res.body.propinas.map((p: { pedido_id: string }) => p.pedido_id)).toEqual([p2.id, p1.id]);
    });

    it('un repartidor sin propinas: total 0 y lista vacía', async () => {
      const res = await recibidas(randomUUID()).expect(200);
      expect(res.body).toEqual({ moneda: 'NIO', total_centavos: 0, cantidad: 0, propinas: [] });
    });

    it.each(['CLIENTE', 'COMERCIO', 'ADMIN'] as const)('el rol %s → 403', async (rol) => {
      await request(app.getHttpServer()).get('/pagos/propinas/recibidas').set('Authorization', bearer(randomUUID(), rol)).expect(403);
    });
  });
});
