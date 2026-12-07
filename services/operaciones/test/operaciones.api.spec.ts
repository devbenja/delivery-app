// API de la torre de control (contracts/api/operaciones.openapi.yaml v0.1.0): solo ADMIN.
// Las llaves del edificio (RBAC): el administrador tiene la llave de la sala de control; las demás llaves no la abren.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import request from 'supertest';
import { contratoApi, type Rol } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { PublicadorReprocesos } from '../src/mensajes/publicador-reprocesos';
import { aLaDlq, bearer, COLA_A, COLA_B, conectarRabbit, esperarHasta, leerDe, sobre, startApp, testDb, TRACEPARENT } from './support/helpers';

describe('API de operaciones', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  const contrato = contratoApi('operaciones.openapi.yaml');
  const adminId = randomUUID();
  const admin = bearer(adminId, 'ADMIN');

  beforeAll(async () => {
    rabbit = await conectarRabbit();
    app = await startApp();
    db = testDb();
  });
  beforeEach(async () => {
    await db.mensajeFallido.deleteMany();
    await rabbit.canal.purgeQueue(COLA_A);
    await rabbit.canal.purgeQueue(COLA_B);
  });
  afterAll(async () => {
    await app?.close();
    await rabbit?.conexion.close();
    await db?.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const get = (url: string, token = admin) => http().get(url).set('Authorization', token);
  const post = (url: string, body?: object, token = admin) => http().post(url).set('Authorization', token).send(body);

  /** Deja un mensaje en la DLQ y espera a que operaciones lo archive. Devuelve su id. */
  async function fallido(cola = COLA_A, evento: object = sobre(), headers?: Record<string, unknown>): Promise<string> {
    const messageId = await aLaDlq(rabbit.canal, cola, evento, headers);
    const m = await esperarHasta(() => db.mensajeFallido.findFirst({ where: { messageId } }));
    return m.id;
  }

  const esProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('solo ADMIN (RBAC)', () => {
    const id = randomUUID();
    const rutas: [string, string][] = [
      ['GET', '/operaciones/mensajes-fallidos'],
      ['GET', `/operaciones/mensajes-fallidos/${id}`],
      ['POST', `/operaciones/mensajes-fallidos/${id}/reprocesar`],
      ['POST', `/operaciones/mensajes-fallidos/${id}/descartar`],
      ['GET', '/operaciones/auditoria'],
    ];

    it.each(rutas)('%s %s sin token → 401', async (metodo, url) => {
      esProblema(await (metodo === 'GET' ? http().get(url) : http().post(url).send({ nota: 'algo' })), 401);
    });

    it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR'] as Rol[])('el rol %s → 403 en todas las rutas', async (rol) => {
      const token = bearer(randomUUID(), rol);
      for (const [metodo, url] of rutas) {
        esProblema(await (metodo === 'GET' ? get(url, token) : post(url, { nota: 'algo' }, token)), 403);
      }
    });
  });

  describe('GET /operaciones/mensajes-fallidos', () => {
    it('lista los pendientes, del más nuevo al más viejo, con el total por cola', async () => {
      const a1 = await fallido(COLA_A);
      const a2 = await fallido(COLA_A);
      const b1 = await fallido(COLA_B);

      const res = await get('/operaciones/mensajes-fallidos').expect(200);

      expect(contrato.validar('PaginaMensajesFallidos', res.body)).toEqual({ ok: true });
      expect(res.body.mensajes.map((m: { id: string }) => m.id)).toEqual([b1, a2, a1]);
      expect(res.body.pendientes_por_cola).toEqual({ [COLA_A]: 2, [COLA_B]: 1 });
      expect(res.body.siguiente_cursor).toBeNull();
      expect(res.body.mensajes[0]).toMatchObject({ cola_origen: COLA_B, motivo: 'REINTENTOS_AGOTADOS', estado: 'PENDIENTE', event_type: 'pago.aprobado.v1' });
    });

    it('filtra por cola y por estado', async () => {
      const a = await fallido(COLA_A);
      await fallido(COLA_B);
      const descartado = await fallido(COLA_A);
      await post(`/operaciones/mensajes-fallidos/${descartado}/descartar`, { nota: 'evento de prueba' }).expect(200);

      const porCola = await get(`/operaciones/mensajes-fallidos?cola=${COLA_A}`).expect(200);
      expect(porCola.body.mensajes.map((m: { id: string }) => m.id)).toEqual([a]);

      const descartados = await get('/operaciones/mensajes-fallidos?estado=DESCARTADO').expect(200);
      expect(descartados.body.mensajes.map((m: { id: string }) => m.id)).toEqual([descartado]);
      // El total por cola cuenta solo pendientes, sea cual sea el filtro.
      expect(descartados.body.pendientes_por_cola).toEqual({ [COLA_A]: 1, [COLA_B]: 1 });
    });

    it('pagina por cursor sin repetir ni saltear', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push(await fallido());

      const p1 = await get('/operaciones/mensajes-fallidos?limite=2').expect(200);
      const p2 = await get(`/operaciones/mensajes-fallidos?limite=2&cursor=${p1.body.siguiente_cursor}`).expect(200);
      const p3 = await get(`/operaciones/mensajes-fallidos?limite=2&cursor=${p2.body.siguiente_cursor}`).expect(200);

      const vistos = [...p1.body.mensajes, ...p2.body.mensajes, ...p3.body.mensajes].map((m: { id: string }) => m.id);
      expect(vistos).toEqual([...ids].reverse());
      expect(p3.body.siguiente_cursor).toBeNull();
    });

    it.each([
      ['estado=BORRADO', 'estado'],
      ['limite=0', 'limite'],
      ['limite=51', 'limite'],
      ['limite=abc', 'limite'],
      ['cola=Pedidos%20Saga', 'cola'],
      ['cursor=no-es-un-cursor', 'cursor'],
    ])('?%s → 400 en el campo %s', async (query, campo) => {
      const res = await get(`/operaciones/mensajes-fallidos?${query}`);
      esProblema(res, 400);
      expect(res.body.errores.map((e: { campo: string }) => e.campo)).toContain(campo);
    });
  });

  describe('GET /operaciones/mensajes-fallidos/{id}', () => {
    it('devuelve el mensaje completo según el contrato, con el contenido como texto', async () => {
      const evento = sobre('stock.reservado.v1');
      const id = await fallido(COLA_A, evento);

      const res = await get(`/operaciones/mensajes-fallidos/${id}`).expect(200);

      expect(contrato.validar('MensajeFallido', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ id, cola_origen: COLA_A, event_type: 'stock.reservado.v1', event_id: evento.event_id, intentos: 3, estado: 'PENDIENTE' });
      expect(JSON.parse(res.body.contenido)).toEqual(evento);
    });

    it('un id que no existe → 404; uno mal formado → 400', async () => {
      esProblema(await get(`/operaciones/mensajes-fallidos/${randomUUID()}`), 404);
      esProblema(await get('/operaciones/mensajes-fallidos/123'), 400);
    });
  });

  describe('POST /operaciones/mensajes-fallidos/{id}/reprocesar', () => {
    it('devuelve el cuerpo intacto a su cola de origen, sin x-intentos, con traceparent y quién lo reprocesó', async () => {
      const evento = sobre();
      const id = await fallido(COLA_A, evento);

      const res = await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`, { nota: 'ya se levantó la base' }).expect(200);

      expect(contrato.validar('MensajeFallido', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ estado: 'REPROCESADO', resuelto_por: adminId });
      expect(res.body.resuelto_en).not.toBeNull();

      const reenviado = await leerDe(rabbit.canal, COLA_A);
      expect(reenviado).toBeDefined();
      expect(JSON.parse(reenviado!.content.toString())).toEqual(evento);
      const headers = reenviado!.properties.headers ?? {};
      expect(headers).toMatchObject({ traceparent: TRACEPARENT, 'x-reprocesado-por': adminId });
      for (const h of ['x-intentos', 'x-motivo', 'x-error', 'x-fallo-en', 'x-cola-origen']) expect(headers[h]).toBeUndefined();
      expect(reenviado!.properties.messageId).toBe((await db.mensajeFallido.findUnique({ where: { id } }))!.messageId);
    });

    it('anota en la auditoría quién, qué, sobre qué y por qué', async () => {
      const id = await fallido();

      await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`, { nota: 'ya se levantó la base' }).expect(200);

      const entrada = await db.auditoria.findFirst({ where: { objetivo: `mensaje-fallido:${id}` } });
      expect(entrada).toMatchObject({ actorId: adminId, accion: 'MENSAJE_REPROCESADO', nota: 'ya se levantó la base' });
      expect(entrada!.traceId).toMatch(/^[0-9a-f]{32}$/);
    });

    it('la nota es opcional', async () => {
      const id = await fallido();
      await http().post(`/operaciones/mensajes-fallidos/${id}/reprocesar`).set('Authorization', admin).expect(200);
      expect(await db.auditoria.findFirst({ where: { objetivo: `mensaje-fallido:${id}` } })).toMatchObject({ nota: null });
    });

    it('uno ya resuelto → 409 y no se reenvía otra vez', async () => {
      const id = await fallido();
      await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`).expect(200);
      await leerDe(rabbit.canal, COLA_A);

      esProblema(await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`), 409);
      esProblema(await post(`/operaciones/mensajes-fallidos/${id}/descartar`, { nota: 'tarde' }), 409);
      expect(await leerDe(rabbit.canal, COLA_A, 300)).toBeUndefined();
      expect(await db.auditoria.count({ where: { objetivo: `mensaje-fallido:${id}` } })).toBe(1);
    });

    it('dos administradores al mismo tiempo: uno gana, el otro recibe 409, y se reenvía una sola vez', async () => {
      const id = await fallido();
      const otro = bearer(randomUUID(), 'ADMIN');

      const [a, b] = await Promise.all([post(`/operaciones/mensajes-fallidos/${id}/reprocesar`), post(`/operaciones/mensajes-fallidos/${id}/reprocesar`, {}, otro)]);

      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await leerDe(rabbit.canal, COLA_A)).toBeDefined();
      expect(await leerDe(rabbit.canal, COLA_A, 300)).toBeUndefined();
    });

    it('si RabbitMQ no acepta el mensaje → 503 y no cambia nada (sigue PENDIENTE, sin auditoría)', async () => {
      const id = await fallido();
      const espia = vi.spyOn(app.get(PublicadorReprocesos), 'publicar').mockRejectedValueOnce(new Error('canal cerrado'));

      esProblema(await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`), 503);

      espia.mockRestore();
      expect(await db.mensajeFallido.findUnique({ where: { id } })).toMatchObject({ estado: 'PENDIENTE', resueltoPor: null });
      expect(await db.auditoria.count({ where: { objetivo: `mensaje-fallido:${id}` } })).toBe(0);
      // Se puede volver a intentar.
      await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`).expect(200);
    });

    it('404 si no existe; 400 si la nota es demasiado larga o trae campos de más', async () => {
      esProblema(await post(`/operaciones/mensajes-fallidos/${randomUUID()}/reprocesar`), 404);
      const id = await fallido();
      esProblema(await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`, { nota: 'x'.repeat(501) }), 400);
      esProblema(await post(`/operaciones/mensajes-fallidos/${id}/reprocesar`, { estado: 'PENDIENTE' }), 400);
    });
  });

  describe('POST /operaciones/mensajes-fallidos/{id}/descartar', () => {
    it('lo marca DESCARTADO, no lo reenvía y anota el motivo en la auditoría', async () => {
      const id = await fallido();

      const res = await post(`/operaciones/mensajes-fallidos/${id}/descartar`, { nota: 'evento de una prueba manual' }).expect(200);

      expect(contrato.validar('MensajeFallido', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ estado: 'DESCARTADO', resuelto_por: adminId });
      expect(await leerDe(rabbit.canal, COLA_A, 300)).toBeUndefined();
      expect(await db.auditoria.findFirst({ where: { objetivo: `mensaje-fallido:${id}` } })).toMatchObject({
        accion: 'MENSAJE_DESCARTADO',
        nota: 'evento de una prueba manual',
        actorId: adminId,
      });
    });

    it.each([[undefined], [{}], [{ nota: 'no' }], [{ nota: 'x'.repeat(501) }]])('sin una nota de 3 a 500 caracteres (%j) → 400', async (body) => {
      const id = await fallido();
      const res = await post(`/operaciones/mensajes-fallidos/${id}/descartar`, body);
      esProblema(res, 400);
      expect(await db.mensajeFallido.findUnique({ where: { id } })).toMatchObject({ estado: 'PENDIENTE' });
    });
  });

  describe('GET /operaciones/auditoria', () => {
    it('lista las acciones de la más nueva a la más vieja, según el contrato, paginadas', async () => {
      const a = await fallido();
      const b = await fallido();
      const c = await fallido();
      await post(`/operaciones/mensajes-fallidos/${a}/reprocesar`).expect(200);
      await post(`/operaciones/mensajes-fallidos/${b}/descartar`, { nota: 'duplicado' }).expect(200);
      await post(`/operaciones/mensajes-fallidos/${c}/reprocesar`, { nota: 'otra vez' }).expect(200);

      const p1 = await get('/operaciones/auditoria?limite=2').expect(200);
      const p2 = await get(`/operaciones/auditoria?limite=1&cursor=${p1.body.siguiente_cursor}`).expect(200);

      expect(contrato.validar('PaginaAuditoria', p1.body)).toEqual({ ok: true });
      const objetivos = [...p1.body.entradas, ...p2.body.entradas].map((e: { objetivo: string }) => e.objetivo);
      expect(objetivos).toEqual([`mensaje-fallido:${c}`, `mensaje-fallido:${b}`, `mensaje-fallido:${a}`]);
      expect(p1.body.entradas[1]).toMatchObject({ accion: 'MENSAJE_DESCARTADO', nota: 'duplicado', actor_id: adminId });
    });

    it('?limite=0 o un cursor inventado → 400', async () => {
      esProblema(await get('/operaciones/auditoria?limite=0'), 400);
      esProblema(await get('/operaciones/auditoria?cursor=abc'), 400);
    });

    it('es de solo agregar: la base rechaza modificar, borrar o vaciar entradas', async () => {
      const id = await fallido();
      await post(`/operaciones/mensajes-fallidos/${id}/descartar`, { nota: 'para el acta' }).expect(200);
      const entrada = (await db.auditoria.findFirst({ where: { objetivo: `mensaje-fallido:${id}` } }))!;

      await expect(db.auditoria.update({ where: { id: entrada.id }, data: { nota: 'otra cosa' } })).rejects.toThrow(/solo agregar/);
      await expect(db.auditoria.delete({ where: { id: entrada.id } })).rejects.toThrow(/solo agregar/);
      await expect(db.$executeRawUnsafe('TRUNCATE auditoria')).rejects.toThrow(/solo agregar/);
      expect(await db.auditoria.findUnique({ where: { id: entrada.id } })).toMatchObject({ nota: 'para el acta' });
    });
  });
});
