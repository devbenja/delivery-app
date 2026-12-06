// Tests de integración de la API de lectura contra contracts/api/notificaciones.openapi.yaml
import { randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { bearer, startApp, testDb } from './support/helpers';

describe('API de notificaciones', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('notificaciones.openapi.yaml');

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  /** Guarda un aviso directo en la base (esta API no depende de cómo se generó). */
  async function aviso(destinatarioId: string, { minutosAtras = 0, leida = false, tipo = 'PEDIDO_NUEVO' as 'PEDIDO_NUEVO' | 'PEDIDO_RECIBIDO' } = {}) {
    return db.notificacion.create({
      data: {
        id: randomUUID(),
        eventId: randomUUID(),
        traceId: randomBytes(16).toString('hex'),
        destinatarioId,
        destinatarioTipo: tipo === 'PEDIDO_NUEVO' ? 'COMERCIO' : 'CLIENTE',
        tipo,
        pedidoId: randomUUID(),
        titulo: tipo === 'PEDIDO_NUEVO' ? 'Tienes un pedido nuevo' : 'Recibimos tu pedido',
        mensaje: '3 productos por $ 33,00. Entrega en Av. Corrientes 1234.',
        creadoEn: new Date(Date.now() - minutosAtras * 60_000),
        leidaEn: leida ? new Date() : null,
      },
    });
  }

  const esperarProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('GET /notificaciones', () => {
    it('devuelve solo los avisos no leídos del usuario, del más nuevo al más viejo', async () => {
      const comercio = randomUUID();
      const viejo = await aviso(comercio, { minutosAtras: 10 });
      const nuevo = await aviso(comercio, { minutosAtras: 1 });
      await aviso(comercio, { minutosAtras: 5, leida: true });
      await aviso(randomUUID()); // de otra persona

      const res = await http().get('/notificaciones').set('Authorization', bearer(comercio));

      expect(res.status).toBe(200);
      expect(contrato.validar('ListaNotificaciones', res.body)).toEqual({ ok: true });
      expect(res.body.notificaciones.map((n: { id: string }) => n.id)).toEqual([nuevo.id, viejo.id]);
      expect(res.body.no_leidas).toBe(2);
      expect(res.body.notificaciones[0]).toMatchObject({ tipo: 'PEDIDO_NUEVO', titulo: 'Tienes un pedido nuevo', pedido_id: nuevo.pedidoId, leida_en: null });
    });

    it('estado=todas incluye también los leídos', async () => {
      const comercio = randomUUID();
      await aviso(comercio);
      const leido = await aviso(comercio, { minutosAtras: 1, leida: true });

      const res = await http().get('/notificaciones?estado=todas').set('Authorization', bearer(comercio));

      expect(res.body.notificaciones).toHaveLength(2);
      expect(res.body.notificaciones[1]).toMatchObject({ id: leido.id, leida_en: expect.any(String) });
      expect(res.body.no_leidas).toBe(1);
    });

    it('limite recorta la lista, pero no_leidas cuenta el total', async () => {
      const comercio = randomUUID();
      for (let i = 0; i < 3; i++) await aviso(comercio, { minutosAtras: i });

      const res = await http().get('/notificaciones?limite=1').set('Authorization', bearer(comercio));

      expect(res.body.notificaciones).toHaveLength(1);
      expect(res.body.no_leidas).toBe(3);
    });

    it('funciona para cualquier rol: un CLIENTE ve sus "Recibimos tu pedido"', async () => {
      const cliente = randomUUID();
      await aviso(cliente, { tipo: 'PEDIDO_RECIBIDO' });

      const res = await http().get('/notificaciones').set('Authorization', bearer(cliente, 'CLIENTE'));

      expect(res.body.notificaciones).toEqual([expect.objectContaining({ tipo: 'PEDIDO_RECIBIDO' })]);
    });

    it.each([
      ['estado', 'estado=leidas'],
      ['limite', 'limite=0'],
      ['limite', 'limite=101'],
      ['limite', 'limite=abc'],
    ])('rechaza %s inválido (%s) con 400', async (campo, query) => {
      const res = await http().get(`/notificaciones?${query}`).set('Authorization', bearer(randomUUID()));

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual([expect.objectContaining({ campo })]);
    });

    it('sin token responde 401 con WWW-Authenticate', async () => {
      const res = await http().get('/notificaciones');

      esperarProblema(res, 401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    });
  });

  describe('PUT /notificaciones/:id/leida', () => {
    it('marca el aviso como leído: 204 y deja de aparecer entre los no leídos', async () => {
      const comercio = randomUUID();
      const n = await aviso(comercio);

      const res = await http().put(`/notificaciones/${n.id}/leida`).set('Authorization', bearer(comercio));

      expect(res.status).toBe(204);
      expect((await db.notificacion.findUnique({ where: { id: n.id } }))?.leidaEn).toBeInstanceOf(Date);
      const lista = await http().get('/notificaciones').set('Authorization', bearer(comercio));
      expect(lista.body).toEqual({ notificaciones: [], no_leidas: 0 });
    });

    it('es idempotente: repetirlo responde 204 y no cambia la fecha de la primera lectura', async () => {
      const comercio = randomUUID();
      const n = await aviso(comercio);
      await http().put(`/notificaciones/${n.id}/leida`).set('Authorization', bearer(comercio));
      const primera = (await db.notificacion.findUnique({ where: { id: n.id } }))!.leidaEn;

      const res = await http().put(`/notificaciones/${n.id}/leida`).set('Authorization', bearer(comercio));

      expect(res.status).toBe(204);
      expect((await db.notificacion.findUnique({ where: { id: n.id } }))!.leidaEn).toEqual(primera);
    });

    it('el aviso de otra persona responde 404 y no se marca', async () => {
      const n = await aviso(randomUUID());

      esperarProblema(await http().put(`/notificaciones/${n.id}/leida`).set('Authorization', bearer(randomUUID())), 404);
      expect((await db.notificacion.findUnique({ where: { id: n.id } }))?.leidaEn).toBeNull();
    });

    it('un aviso que no existe responde 404', async () => {
      esperarProblema(await http().put(`/notificaciones/${randomUUID()}/leida`).set('Authorization', bearer(randomUUID())), 404);
    });

    it('un id que no es UUID responde 400', async () => {
      const res = await http().put('/notificaciones/no-es-un-uuid/leida').set('Authorization', bearer(randomUUID()));

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual([expect.objectContaining({ campo: 'notificacionId' })]);
    });

    it('sin token responde 401', async () => {
      esperarProblema(await http().put(`/notificaciones/${randomUUID()}/leida`), 401);
    });
  });
});
