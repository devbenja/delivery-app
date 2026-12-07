// Lo que ve el panel de administración en pedidos (contracts/api/pedidos.openapi.yaml v0.7.0):
// todos los pedidos de la plataforma y las métricas del día.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import { bearer, startApp, testDb } from './support/helpers';

const api = contratoApi('pedidos.openapi.yaml');
type Estado = 'CREADO' | 'PENDIENTE_PAGO' | 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';

describe('Pedidos para el administrador', () => {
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
  const admin = () => bearer(randomUUID(), 'ADMIN');

  async function insertar(o: { estado: Estado; creado: string; subtotal?: number; envio?: number; motivo?: string; comercio?: string }) {
    const subtotal = o.subtotal ?? 10_000;
    const envio = o.envio ?? 3_000;
    const id = randomUUID();
    await db.pedido.create({
      data: {
        id,
        clienteId: randomUUID(),
        comercioId: o.comercio ?? randomUUID(),
        estado: o.estado,
        motivoCancelacion: o.motivo ?? null,
        subtotalCentavos: subtotal,
        costoEnvioCentavos: envio,
        totalCentavos: subtotal + envio,
        moneda: 'NIO',
        direccionCalle: 'Altamira, Managua',
        direccionLat: 12.12,
        direccionLng: -86.25,
        vencePagoEn: new Date(o.creado),
        creadoEn: new Date(o.creado),
        items: { create: [{ posicion: 0, productoId: randomUUID(), nombre: 'Nacatamal', cantidad: 1, precioUnitarioCentavos: subtotal }] },
      },
    });
    return id;
  }

  /** Un día propio para cada test (las métricas son de toda la plataforma: así no se pisan). */
  let dia = 0;
  const diaNuevo = () => {
    dia += 1;
    return `2031-03-${String(dia).padStart(2, '0')}`;
  };
  /** Las 13:00 en Managua de ese día (19:00 UTC). */
  const alMediodia = (fecha: string) => `${fecha}T19:00:00Z`;

  describe('GET /pedidos como ADMIN', () => {
    it('ve los pedidos de todos los comercios y en cualquier estado, también los cancelados antes del pago', async () => {
      const fecha = diaNuevo();
      const a = await insertar({ estado: 'PENDIENTE_PAGO', creado: alMediodia(fecha) });
      const b = await insertar({ estado: 'CANCELADO', motivo: 'PAGO_VENCIDO', creado: alMediodia(fecha) });
      const c = await insertar({ estado: 'EN_CAMINO', creado: alMediodia(fecha) });

      const res = await http()
        .get(`/pedidos?desde=${fecha}T06:00:00Z&hasta=${fecha}T23:59:59Z&limite=50`)
        .set('Authorization', admin())
        .expect(200);

      expect(api.validar('PaginaPedidos', res.body)).toEqual({ ok: true });
      expect(res.body.pedidos.map((p: { id: string }) => p.id).sort()).toEqual([a, b, c].sort());
    });

    it('filtra por estado y pagina con cursor igual que para los demás roles', async () => {
      const fecha = diaNuevo();
      for (let i = 0; i < 3; i++) await insertar({ estado: 'CONFIRMADO', creado: `${fecha}T1${i}:00:00Z` });
      await insertar({ estado: 'ENTREGADO', creado: `${fecha}T15:00:00Z` });
      const filtro = `estado=CONFIRMADO&desde=${fecha}T00:00:00Z&hasta=${fecha}T23:59:59Z&limite=2`;

      const p1 = await http().get(`/pedidos?${filtro}`).set('Authorization', admin()).expect(200);
      const p2 = await http().get(`/pedidos?${filtro}&cursor=${encodeURIComponent(p1.body.siguiente_cursor)}`).set('Authorization', admin()).expect(200);

      expect(p1.body.pedidos).toHaveLength(2);
      expect(p2.body.pedidos).toHaveLength(1);
      expect(p2.body.siguiente_cursor).toBeNull();
      expect([...p1.body.pedidos, ...p2.body.pedidos].every((p: { estado: string }) => p.estado === 'CONFIRMADO')).toBe(true);
    });

    it('el repartidor sigue sin historial aquí → 403', async () => {
      expect((await http().get('/pedidos').set('Authorization', bearer(randomUUID(), 'REPARTIDOR'))).status).toBe(403);
    });
  });

  describe('GET /pedidos/metricas', () => {
    it('cuenta los pedidos creados ese día en Managua, de todos los comercios, según el contrato', async () => {
      const fecha = diaNuevo();
      await insertar({ estado: 'ENTREGADO', subtotal: 20_000, envio: 3_000, creado: alMediodia(fecha) });
      await insertar({ estado: 'ENTREGADO', subtotal: 10_000, envio: 4_000, creado: alMediodia(fecha) });
      await insertar({ estado: 'EN_PREPARACION', creado: alMediodia(fecha) });
      await insertar({ estado: 'CONFIRMADO', creado: alMediodia(fecha) });
      await insertar({ estado: 'PENDIENTE_PAGO', creado: alMediodia(fecha) });
      await insertar({ estado: 'CANCELADO', motivo: 'SIN_STOCK', creado: alMediodia(fecha) });
      await insertar({ estado: 'CANCELADO', motivo: 'SIN_STOCK', creado: alMediodia(fecha) });
      await insertar({ estado: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO', creado: alMediodia(fecha) });
      // 23:30 del día anterior en Managua (05:30 UTC de este día): no cuenta.
      await insertar({ estado: 'ENTREGADO', creado: `${fecha}T05:30:00Z` });

      const res = await http().get(`/pedidos/metricas?fecha=${fecha}`).set('Authorization', admin()).expect(200);

      expect(api.validar('MetricasDelDia', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual({
        fecha,
        zona_horaria: 'America/Managua',
        moneda: 'NIO',
        creados: 8,
        esperando_pago: 1,
        en_curso: 2,
        entregados: 2,
        cancelados: 3,
        cancelados_por_motivo: { SIN_STOCK: 2, RECHAZADO_POR_COMERCIO: 1 },
        facturado_centavos: 37_000,
        envio_centavos: 7_000,
        ticket_promedio_centavos: 18_500,
      });
    });

    it('un día sin pedidos da todo en cero (y el ticket promedio no divide por cero)', async () => {
      const fecha = diaNuevo();
      const res = await http().get(`/pedidos/metricas?fecha=${fecha}`).set('Authorization', admin()).expect(200);
      expect(res.body).toMatchObject({ creados: 0, entregados: 0, facturado_centavos: 0, ticket_promedio_centavos: 0, cancelados_por_motivo: {} });
    });

    it('sin fecha es hoy en Managua', async () => {
      const res = await http().get('/pedidos/metricas').set('Authorization', admin()).expect(200);
      expect(res.body.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('solo ADMIN: el comercio usa su resumen → 403; fecha inválida → 400', async () => {
      expect((await http().get('/pedidos/metricas').set('Authorization', bearer(randomUUID(), 'COMERCIO'))).status).toBe(403);
      expect((await http().get('/pedidos/metricas?fecha=ayer').set('Authorization', admin())).status).toBe(400);
    });
  });
});
