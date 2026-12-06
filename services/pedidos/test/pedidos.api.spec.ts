// Tests de integración de la API REST contra contracts/api/pedidos.openapi.yaml
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../src/generated/prisma/client';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { bearer, crearPedido, pedidoValido, startApp, testDb } from './support/helpers';

describe('API de pedidos', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('pedidos.openapi.yaml');

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const crear = (body: object = pedidoValido()) => crearPedido(app, body);

  describe('POST /pedidos', () => {
    it('crea el pedido en estado CREADO y responde 201 cumpliendo el contrato', async () => {
      const body = pedidoValido();

      const res = await crear(body);

      expect(res.status).toBe(201);
      expect(contrato.validar('Pedido', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({
        estado: 'CREADO',
        cliente_id: body.cliente_id,
        comercio_id: body.comercio_id,
        moneda: 'ARS',
        items: body.items,
        direccion_entrega: body.direccion_entrega,
        notas: 'Sin cebolla',
      });
      expect(res.headers.location).toBe(`/pedidos/${res.body.id}`);
    });

    it('calcula el total en el servidor: 2 × 1250 + 1 × 800 = 3300 centavos', async () => {
      const res = await crear();

      expect(res.status).toBe(201);
      expect(res.body.total_centavos).toBe(3300);
    });

    it('rechaza un pedido sin items con 400 Problem Details y el detalle del campo', async () => {
      const res = await crear({ ...pedidoValido(), items: [] });

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'items' })]));
    });

    it('rechaza cantidades menores a 1 indicando el item exacto', async () => {
      const body = pedidoValido();
      body.items[1].cantidad = 0;

      const res = await crear(body);

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'items[1].cantidad' })]));
    });

    it('rechaza campos obligatorios faltantes', async () => {
      const { comercio_id: _omitido, ...sinComercio } = pedidoValido();

      const res = await crear(sinComercio);

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'comercio_id' })]));
    });

    it('rechaza propiedades que no están en el contrato', async () => {
      const res = await crear({ ...pedidoValido(), total_centavos: 1 });

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'total_centavos' })]));
    });

    it('no guarda nada cuando la validación falla', async () => {
      const body = { ...pedidoValido(), items: [] };

      await crear(body);

      expect(await db.pedido.count({ where: { clienteId: body.cliente_id } })).toBe(0);
    });
  });

  describe('POST /pedidos: quién puede crear', () => {
    it('sin token responde 401 con WWW-Authenticate y no guarda nada', async () => {
      const body = pedidoValido();

      const res = await http().post('/pedidos').send(body);

      expect(res.status).toBe(401);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(await db.pedido.count({ where: { clienteId: body.cliente_id } })).toBe(0);
    });

    it('con un token firmado por otra clave responde 401', async () => {
      const body = pedidoValido();

      const res = await http().post('/pedidos').set('Authorization', bearer(body.cliente_id, 'CLIENTE', { falsificado: true })).send(body);

      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/invalid_token/);
    });

    it('un cliente no puede crear un pedido a nombre de otro: 403 y no guarda nada', async () => {
      const body = pedidoValido();

      const res = await http().post('/pedidos').set('Authorization', bearer(randomUUID())).send(body);

      expect(res.status).toBe(403);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      expect(await db.pedido.count({ where: { clienteId: body.cliente_id } })).toBe(0);
    });

    it.each(['COMERCIO', 'REPARTIDOR', 'ADMIN'] as const)('el rol %s no puede crear pedidos: 403', async (rol) => {
      const body = pedidoValido();

      const res = await http().post('/pedidos').set('Authorization', bearer(body.cliente_id, rol)).send(body);

      expect(res.status).toBe(403);
      expect(await db.pedido.count({ where: { clienteId: body.cliente_id } })).toBe(0);
    });
  });

  describe('Outbox: pedido y evento en la misma transacción', () => {
    it('al crear un pedido registra exactamente un evento pedido.creado.v1 pendiente en la outbox', async () => {
      const res = await crear();

      const eventos = await db.outboxEvent.findMany({ where: { aggregateId: res.body.id } });
      expect(eventos).toHaveLength(1);
      expect(eventos[0]).toMatchObject({
        aggregateType: 'pedido',
        eventType: 'pedido.creado.v1',
        publishedAt: null, // el worker está apagado en este archivo: el evento espera en la bandeja
      });
      expect(eventos[0].payload).toMatchObject({ event_id: eventos[0].id, payload: { pedido_id: res.body.id } });
    });

    it('si falla el registro del evento, tampoco se guarda el pedido (atomicidad)', async () => {
      const body = pedidoValido();
      // Simulamos una falla "a mitad de camino": la tabla outbox desaparece momentáneamente.
      await db.$executeRawUnsafe('ALTER TABLE outbox_events RENAME TO outbox_events_fuera_de_servicio');
      try {
        const res = await crear(body);

        expect(res.status).toBe(500);
        expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
        expect(res.body.detail ?? '').not.toMatch(/outbox|relation|prisma/i); // no se filtran detalles internos
      } finally {
        await db.$executeRawUnsafe('ALTER TABLE outbox_events_fuera_de_servicio RENAME TO outbox_events');
      }

      expect(await db.pedido.count({ where: { clienteId: body.cliente_id } })).toBe(0);
    });
  });

  describe('GET /pedidos/:pedidoId', () => {
    it('el cliente dueño ve su pedido', async () => {
      const creado = await crear();

      const res = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(creado.body.cliente_id));

      expect(res.status).toBe(200);
      expect(contrato.validar('Pedido', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual(creado.body);
    });

    it('un ADMIN ve cualquier pedido', async () => {
      const creado = await crear();

      const res = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(randomUUID(), 'ADMIN'));

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(creado.body.id);
    });

    it('otro cliente recibe 404, igual que si el pedido no existiera (no revela que existe)', async () => {
      const creado = await crear();

      const res = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(randomUUID()));

      expect(res.status).toBe(404);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      expect(JSON.stringify(res.body)).not.toContain(creado.body.cliente_id);
    });

    it('el rol REPARTIDOR no consulta pedidos aquí (lo suyo lo ve en despacho): 403', async () => {
      const creado = await crear();

      const res = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(randomUUID(), 'REPARTIDOR'));

      expect(res.status).toBe(403);
    });

    it('v0.4.0: el comercio ve los pedidos de su negocio; el de otro comercio responde 404', async () => {
      const creado = await crear();

      const propio = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(creado.body.comercio_id, 'COMERCIO'));
      const ajeno = await http().get(`/pedidos/${creado.body.id}`).set('Authorization', bearer(randomUUID(), 'COMERCIO'));

      expect(propio.status).toBe(200);
      expect(propio.body.id).toBe(creado.body.id);
      expect(ajeno.status).toBe(404);
    });

    it('sin token responde 401', async () => {
      const creado = await crear();

      const res = await http().get(`/pedidos/${creado.body.id}`);

      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    });

    it('responde 404 Problem Details si el pedido no existe', async () => {
      const res = await http().get(`/pedidos/${randomUUID()}`).set('Authorization', bearer(randomUUID(), 'ADMIN'));

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
    });

    it('responde 400 si el id no es un UUID', async () => {
      const res = await http().get('/pedidos/no-es-un-uuid').set('Authorization', bearer(randomUUID()));

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual([expect.objectContaining({ campo: 'pedidoId' })]);
    });
  });
});
