// POST /pagos y GET /pagos/{id} contra contracts/api/pagos.openapi.yaml: cobro, validación, roles y propiedad.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import type { PasarelaSimulada } from '../src/pasarela/pasarela';
import { bearer, nuevaClave, nuevoCliente, pagar, PedidosFalso, startApp, testDb } from './support/helpers';

describe('API de pagos', () => {
  const contrato = contratoApi('pagos.openapi.yaml');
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

  describe('POST /pagos', () => {
    it('cobra el total del pedido (leído del servicio de pedidos) y responde 201 con el pago APROBADO', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente, { total_centavos: 145050 });

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' });

      expect(res.status).toBe(201);
      expect(contrato.validar('Pago', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({
        pedido_id: pedido.id,
        cliente_id: cliente,
        estado: 'APROBADO',
        monto_centavos: 145050,
        moneda: 'NIO',
        tarjeta: { marca: 'VISA', ultimos4: '4242' },
        motivo_rechazo: null,
      });
      expect(res.body.autorizacion).toEqual(expect.any(String));
      expect(res.headers.location).toBe(`/pagos/${res.body.id}`);
      expect(res.headers['idempotent-replayed']).toBeUndefined();
      expect(pasarela.cargos.filter((c) => c.referencia === res.body.id)).toEqual([
        expect.objectContaining({ montoCentavos: 145050, moneda: 'NIO' }),
      ]);
      // Pregunta a pedidos con el token de la persona: pedidos decide si el pedido es suyo.
      const llamada = pedidos.llamadas.at(-1)!;
      expect(llamada.url).toBe(`/pedidos/${pedido.id}`);
      expect(JSON.parse(Buffer.from(llamada.authorization!.split('.')[1], 'base64url').toString()).sub).toBe(cliente);
    });

    it('una tarjeta rechazada también es un intento terminado: 201 con estado RECHAZADO y el motivo', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_fondos_insuficientes' });

      expect(res.status).toBe(201);
      expect(contrato.validar('Pago', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ estado: 'RECHAZADO', motivo_rechazo: 'FONDOS_INSUFICIENTES', autorizacion: null });
    });

    it('después de un rechazo se puede pagar el mismo pedido con otra tarjeta (y otra clave)', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_tarjeta_vencida' }).expect(201);

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_mastercard_aprobada' });

      expect(res.status).toBe(201);
      expect(res.body.estado).toBe('APROBADO');
    });

    it('nunca acepta datos de la tarjeta: solo un token (400)', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const conNumero = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada', numero_tarjeta: '4242424242424242' });
      const sinToken = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: '4242424242424242' });

      expect(conNumero.status).toBe(400);
      expect(sinToken.status).toBe(400);
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(0);
    });

    it('el monto no se acepta en el cuerpo (400): sale siempre del pedido', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada', monto_centavos: 1 });

      expect(res.status).toBe(400);
    });

    it('sin Idempotency-Key, o si no es un UUID → 400 y no se cobra', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };

      const sinClave = await pagar(app, cliente, undefined, body);
      const claveRara = await pagar(app, cliente, 'reintento-1', body);

      expect(sinClave.status).toBe(400);
      expect(sinClave.body.errores).toEqual([expect.objectContaining({ campo: 'Idempotency-Key' })]);
      expect(claveRara.status).toBe(400);
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(0);
    });

    it('sin token → 401; COMERCIO, REPARTIDOR y ADMIN → 403', async () => {
      const pedido = pedidos.nuevo(nuevoCliente());
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };

      await request(app.getHttpServer()).post('/pagos').set('Idempotency-Key', nuevaClave()).send(body).expect(401);
      for (const rol of ['COMERCIO', 'REPARTIDOR', 'ADMIN'] as const) {
        expect((await pagar(app, randomUUID(), nuevaClave(), body, rol)).status).toBe(403);
      }
      expect(pedidos.llamadas.filter((l) => l.url === `/pedidos/${pedido.id}`)).toHaveLength(0);
    });

    it('un pedido ajeno o inexistente → 404, sin cobrar y sin guardar la clave', async () => {
      const ajeno = pedidos.nuevo(nuevoCliente());
      const cliente = nuevoCliente();
      const clave = nuevaClave();

      const res = await pagar(app, cliente, clave, { pedido_id: ajeno.id, token_tarjeta: 'tok_visa_aprobada' });
      const inexistente = await pagar(app, cliente, nuevaClave(), { pedido_id: randomUUID(), token_tarjeta: 'tok_visa_aprobada' });

      expect(res.status).toBe(404);
      expect(inexistente.status).toBe(404);
      expect(await db.pago.count({ where: { pedidoId: ajeno.id } })).toBe(0);
      expect(await db.claveIdempotencia.count({ where: { clienteId: cliente } })).toBe(0);
    });

    it('solo se cobra un pedido PENDIENTE_PAGO: cancelado, todavía reservando stock (CREADO) o ya confirmado → 409', async () => {
      const cliente = nuevoCliente();

      for (const estado of ['CANCELADO', 'CREADO', 'CONFIRMADO']) {
        const pedido = pedidos.nuevo(cliente, { estado });
        const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' });

        expect(res.status).toBe(409);
        expect(res.body.detail).toContain(estado);
      }
    });

    it('si el servicio de pedidos no responde → 502, sin cobrar', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      pedidos.caido = true;
      try {
        const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' });
        expect(res.status).toBe(502);
      } finally {
        pedidos.caido = false;
      }
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(0);
    });

    it('si la pasarela falla antes de cobrar → 502 que pide reintentar con la misma clave', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);

      const res = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_error_pasarela' });

      expect(res.status).toBe(502);
      expect(res.body.detail).toContain('misma Idempotency-Key');
    });
  });

  describe('GET /pagos/{pagoId}', () => {
    async function pagoDe(cliente: string) {
      const pedido = pedidos.nuevo(cliente);
      return (await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201)).body;
    }

    it('el cliente ve su pago', async () => {
      const cliente = nuevoCliente();
      const pago = await pagoDe(cliente);

      const res = await request(app.getHttpServer()).get(`/pagos/${pago.id}`).set('Authorization', bearer(cliente));

      expect(res.status).toBe(200);
      expect(contrato.validar('Pago', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual(pago);
    });

    it('un pago ajeno responde 404; ADMIN lo ve; COMERCIO → 403', async () => {
      const pago = await pagoDe(nuevoCliente());
      const ver = (sub: string, rol: 'CLIENTE' | 'ADMIN' | 'COMERCIO') =>
        request(app.getHttpServer()).get(`/pagos/${pago.id}`).set('Authorization', bearer(sub, rol));

      expect((await ver(nuevoCliente(), 'CLIENTE')).status).toBe(404);
      expect((await ver(randomUUID(), 'ADMIN')).status).toBe(200);
      expect((await ver(randomUUID(), 'COMERCIO')).status).toBe(403);
    });

    it('un id que no es UUID → 400; uno que no existe → 404', async () => {
      const cliente = nuevoCliente();
      await request(app.getHttpServer()).get('/pagos/abc').set('Authorization', bearer(cliente)).expect(400);
      await request(app.getHttpServer()).get(`/pagos/${randomUUID()}`).set('Authorization', bearer(cliente)).expect(404);
    });
  });
});
