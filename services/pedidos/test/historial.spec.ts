// Historial de pedidos con paginación por cursor y resumen del día (contracts/api/pedidos.openapi.yaml v0.5.0).
// Los pedidos se insertan directo en la base, con la fecha que cada test necesita: lo que se prueba es la consulta.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import { bearer, startApp, testDb } from './support/helpers';

const api = contratoApi('pedidos.openapi.yaml');

type Estado = 'CREADO' | 'PENDIENTE_PAGO' | 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';
interface Pagina {
  pedidos: { id: string; estado: string; creado_en: string; cliente_id: string; comercio_id: string }[];
  siguiente_cursor: string | null;
}

describe('Historial y resumen del día', () => {
  let app: INestApplication;
  let db: PrismaClient;

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  /** Inserta un pedido con el estado y la fecha dados. */
  async function insertar(
    o: { cliente?: string; comercio?: string; estado?: Estado; creado: string; total?: number; envio?: number; motivo?: string; id?: string },
  ): Promise<string> {
    const id = o.id ?? randomUUID();
    await db.pedido.create({
      data: {
        id,
        clienteId: o.cliente ?? randomUUID(),
        comercioId: o.comercio ?? randomUUID(),
        estado: o.estado ?? 'ENTREGADO',
        motivoCancelacion: o.motivo ?? null,
        // `total` es lo de los productos; el envío (v0.6.0) se suma aparte.
        subtotalCentavos: o.total ?? 10_000,
        costoEnvioCentavos: o.envio ?? 0,
        totalCentavos: (o.total ?? 10_000) + (o.envio ?? 0),
        moneda: 'NIO',
        direccionCalle: 'Altamira, Managua',
        direccionLat: 12.12,
        direccionLng: -86.25,
        vencePagoEn: new Date(o.creado),
        creadoEn: new Date(o.creado),
        items: { create: [{ posicion: 0, productoId: randomUUID(), nombre: 'Nacatamal', cantidad: 1, precioUnitarioCentavos: o.total ?? 10_000 }] },
      },
    });
    return id;
  }

  const listar = (autorizacion: string, query = '') => http().get(`/pedidos${query}`).set('Authorization', autorizacion);

  /** Recorre todas las páginas siguiendo el cursor, como haría la app con "Cargar más". */
  async function todasLasPaginas(autorizacion: string, filtros: string, limite: number): Promise<{ ids: string[]; paginas: number }> {
    const ids: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const q = `?limite=${limite}${filtros}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const { body } = (await listar(autorizacion, q).expect(200)) as { body: Pagina };
      expect(api.validar('PaginaPedidos', body)).toEqual({ ok: true });
      ids.push(...body.pedidos.map((p) => p.id));
      cursor = body.siguiente_cursor;
      paginas++;
    } while (cursor && paginas < 20);
    return { ids, paginas };
  }

  describe('GET /pedidos como CLIENTE', () => {
    it('solo los suyos, del más nuevo al más viejo, y sin cursor si entran en una página', async () => {
      const cliente = randomUUID();
      const viejo = await insertar({ cliente, creado: '2026-12-01T10:00:00Z' });
      const nuevo = await insertar({ cliente, estado: 'PENDIENTE_PAGO', creado: '2026-12-05T10:00:00Z' });
      await insertar({ creado: '2026-12-03T10:00:00Z' }); // de otro cliente

      const { body } = (await listar(bearer(cliente)).expect(200)) as { body: Pagina };

      expect(body.pedidos.map((p) => p.id)).toEqual([nuevo, viejo]);
      expect(body.siguiente_cursor).toBeNull();
      expect(api.validar('PaginaPedidos', body)).toEqual({ ok: true });
    });

    it('el cursor recorre todo sin repetir ni saltear, aunque varios pedidos tengan la misma hora', async () => {
      const cliente = randomUUID();
      const mismaHora = '2026-12-02T12:00:00Z';
      for (const creado of ['2026-12-01T09:00:00Z', mismaHora, mismaHora, mismaHora, '2026-12-03T09:00:00Z', '2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z']) {
        await insertar({ cliente, creado });
      }
      const { body: todos } = (await listar(bearer(cliente), '?limite=50').expect(200)) as { body: Pagina };

      const { ids, paginas } = await todasLasPaginas(bearer(cliente), '', 2);

      expect(paginas).toBe(4);
      expect(ids).toEqual(todos.pedidos.map((p) => p.id));
      expect(new Set(ids).size).toBe(7);
    });

    it('un pedido nuevo que llega mientras se pagina no corre la página siguiente (el marcapáginas no se mueve)', async () => {
      const cliente = randomUUID();
      const ids = [];
      for (let dia = 1; dia <= 4; dia++) ids.unshift(await insertar({ cliente, creado: `2026-11-0${dia}T10:00:00Z` }));

      const primera = (await listar(bearer(cliente), '?limite=2').expect(200)).body as Pagina;
      await insertar({ cliente, creado: '2026-11-30T10:00:00Z' }); // el cliente pidió otra vez
      const segunda = (await listar(bearer(cliente), `?limite=2&cursor=${encodeURIComponent(primera.siguiente_cursor!)}`).expect(200))
        .body as Pagina;

      expect(primera.pedidos.map((p) => p.id)).toEqual(ids.slice(0, 2));
      expect(segunda.pedidos.map((p) => p.id)).toEqual(ids.slice(2, 4));
    });

    it('filtra por estado (varios, separados por coma) y por fecha (desde incluido, hasta excluido)', async () => {
      const cliente = randomUUID();
      const entregado = await insertar({ cliente, estado: 'ENTREGADO', creado: '2026-12-02T10:00:00Z' });
      const cancelado = await insertar({ cliente, estado: 'CANCELADO', motivo: 'PAGO_VENCIDO', creado: '2026-12-03T10:00:00Z' });
      await insertar({ cliente, estado: 'EN_CAMINO', creado: '2026-12-04T10:00:00Z' });
      const borde = await insertar({ cliente, estado: 'ENTREGADO', creado: '2026-12-05T00:00:00Z' });

      const porEstado = (await listar(bearer(cliente), '?estado=ENTREGADO,CANCELADO').expect(200)).body as Pagina;
      expect(porEstado.pedidos.map((p) => p.id)).toEqual([borde, cancelado, entregado]);

      const porFecha = (await listar(bearer(cliente), '?desde=2026-12-03T00:00:00Z&hasta=2026-12-05T00:00:00Z').expect(200)).body as Pagina;
      expect(porFecha.pedidos.map((p) => p.estado)).toEqual(['EN_CAMINO', 'CANCELADO']);
    });
  });

  describe('GET /pedidos como COMERCIO', () => {
    it('los de su negocio que se llegaron a pagar: no ve los que se cancelaron antes del pago', async () => {
      const comercio = randomUUID();
      const visibles = [
        await insertar({ comercio, estado: 'CONFIRMADO', creado: '2026-12-06T15:00:00Z' }),
        await insertar({ comercio, estado: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO', creado: '2026-12-06T14:00:00Z' }),
        await insertar({ comercio, estado: 'ENTREGADO', creado: '2026-12-06T13:00:00Z' }),
      ];
      await insertar({ comercio, estado: 'CREADO', creado: '2026-12-06T16:00:00Z' });
      await insertar({ comercio, estado: 'PENDIENTE_PAGO', creado: '2026-12-06T16:00:00Z' });
      await insertar({ comercio, estado: 'CANCELADO', motivo: 'PAGO_VENCIDO', creado: '2026-12-06T16:00:00Z' });
      await insertar({ comercio, estado: 'CANCELADO', motivo: 'SIN_STOCK', creado: '2026-12-06T16:00:00Z' });
      await insertar({ estado: 'ENTREGADO', creado: '2026-12-06T16:00:00Z' }); // de otro comercio

      const { body } = (await listar(bearer(comercio, 'COMERCIO')).expect(200)) as { body: Pagina };

      expect(body.pedidos.map((p) => p.id)).toEqual(visibles);
    });

    it('pedir PENDIENTE_PAGO explícitamente no le muestra nada', async () => {
      const comercio = randomUUID();
      await insertar({ comercio, estado: 'PENDIENTE_PAGO', creado: '2026-12-06T16:00:00Z' });

      const { body } = (await listar(bearer(comercio, 'COMERCIO'), '?estado=PENDIENTE_PAGO').expect(200)) as { body: Pagina };

      expect(body.pedidos).toEqual([]);
    });
  });

  describe('GET /pedidos: errores', () => {
    it.each([
      ['un cursor inventado', '?cursor=no-es-un-cursor'],
      ['un cursor bien codificado pero con datos falsos', `?cursor=${Buffer.from(JSON.stringify({ c: 'ayer', i: 'x' })).toString('base64url')}`],
      ['limite 0', '?limite=0'],
      ['limite 51', '?limite=51'],
      ['limite que no es número', '?limite=diez'],
      ['un estado que no existe', '?estado=ENTREGADO,PERDIDO'],
      ['una fecha inválida', '?desde=ayer'],
    ])('%s → 400 Problem Details', async (_caso, query) => {
      const res = await listar(bearer(randomUUID()), query).expect(400);
      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    });

    // ADMIN ve todos desde v0.7.0 (test/admin.spec.ts).
    it.each(['REPARTIDOR'] as const)('rol %s → 403', async (rol) => {
      await listar(bearer(randomUUID(), rol)).expect(403);
    });

    it('sin token → 401', async () => {
      await http().get('/pedidos').expect(401);
    });
  });

  describe('GET /pedidos/resumen', () => {
    it('cuenta el día de Managua (UTC−6): de 00:00 a 24:00 locales', async () => {
      const comercio = randomUUID();
      // 2026-12-06 en Managua = de 2026-12-06T06:00Z a 2026-12-07T06:00Z.
      await insertar({ comercio, estado: 'ENTREGADO', total: 18_000, creado: '2026-12-06T06:00:00Z' }); // 00:00 local
      // v0.6.0: el envío no es del comercio, no cuenta como vendido.
      await insertar({ comercio, estado: 'ENTREGADO', total: 27_000, envio: 6_000, creado: '2026-12-07T05:59:00Z' }); // 23:59 local
      await insertar({ comercio, estado: 'EN_CAMINO', creado: '2026-12-06T18:00:00Z' });
      await insertar({ comercio, estado: 'CONFIRMADO', creado: '2026-12-06T19:00:00Z' });
      await insertar({ comercio, estado: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO', creado: '2026-12-06T20:00:00Z' });
      await insertar({ comercio, estado: 'CANCELADO', motivo: 'PAGO_VENCIDO', creado: '2026-12-06T20:00:00Z' }); // nunca le llegó
      await insertar({ comercio, estado: 'PENDIENTE_PAGO', creado: '2026-12-06T20:00:00Z' }); // todavía no le llegó
      await insertar({ comercio, estado: 'ENTREGADO', creado: '2026-12-06T05:59:00Z' }); // 23:59 del día anterior
      await insertar({ comercio, estado: 'ENTREGADO', creado: '2026-12-07T06:00:00Z' }); // 00:00 del día siguiente

      const { body } = await http().get('/pedidos/resumen?fecha=2026-12-06').set('Authorization', bearer(comercio, 'COMERCIO')).expect(200);

      expect(body).toEqual({
        fecha: '2026-12-06',
        zona_horaria: 'America/Managua',
        moneda: 'NIO',
        entregados: 2,
        total_vendido_centavos: 45_000,
        en_curso: 2,
        rechazados: 1,
      });
      expect(api.validar('ResumenDelDia', body)).toEqual({ ok: true });
    });

    it('sin fecha, es hoy en Managua (y un día sin pedidos da todo en cero)', async () => {
      const hoyManagua = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

      const { body } = await http().get('/pedidos/resumen').set('Authorization', bearer(randomUUID(), 'COMERCIO')).expect(200);

      expect(body).toMatchObject({ fecha: hoyManagua, entregados: 0, total_vendido_centavos: 0, en_curso: 0, rechazados: 0 });
    });

    it.each(['2026-13-01', 'ayer', '2026-02-30'])('fecha %s → 400', async (fecha) => {
      await http().get(`/pedidos/resumen?fecha=${fecha}`).set('Authorization', bearer(randomUUID(), 'COMERCIO')).expect(400);
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'] as const)('rol %s → 403', async (rol) => {
      await http().get('/pedidos/resumen').set('Authorization', bearer(randomUUID(), rol)).expect(403);
    });
  });
});
