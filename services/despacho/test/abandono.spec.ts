// Repartidor que se desconecta (contracts/events/despacho.asyncapi.yaml v0.4.0, sección 2, y
// contracts/api/despacho.openapi.yaml v0.3.0): si todavía no retiró el pedido, se le quita y se reasigna.
// Aquí "desconectado" dura 400 ms y la revisión corre cada 100 ms, para no esperar un minuto.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba } from '@delivery/shared';
import {
  A_1200_M,
  A_300_M,
  bearer,
  conectarRabbit,
  esperarHasta,
  eventoPedidoConfirmado,
  eventoPedidoListo,
  OBELISCO,
  publicar,
  startApp,
  testRedis,
} from './support/helpers';

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ACTIVIDAD_MS = 400;

describe('repartidor que se desconecta', () => {
  let app: INestApplication;
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  let bus: BusDePrueba;
  const admin = bearer(randomUUID(), 'ADMIN');

  beforeAll(async () => {
    app = await startApp({ actividadMs: ACTIVIDAD_MS, revisionAbandonosMs: 100 });
    redis = testRedis();
    rabbit = await conectarRabbit();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.asignado.v1');
  });
  beforeEach(() => redis.flushdb());
  afterAll(async () => {
    await bus?.cerrar();
    await rabbit?.conexion.close();
    redis?.disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const ubicar = (repartidor: string, punto: object) =>
    http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(punto);
  const seguimiento = (pedidoId: string) => http().get(`/pedidos/${pedidoId}/seguimiento`).set('Authorization', admin);
  const miAsignacion = (repartidor: string) =>
    http().get('/repartidores/me/asignacion').set('Authorization', bearer(repartidor, 'REPARTIDOR'));
  const retirar = (pedidoId: string, repartidor: string) =>
    http().put(`/pedidos/${pedidoId}/retirado`).set('Authorization', bearer(repartidor, 'REPARTIDOR'));

  /** Asigna un pedido nuevo al repartidor `quien` (el único conectado en ese momento). */
  async function pedidoAsignadoA(quien: string, listo = false) {
    await ubicar(quien, A_300_M);
    const evento = eventoPedidoConfirmado(OBELISCO);
    await publicar(rabbit.canal, evento);
    if (listo) await publicar(rabbit.canal, eventoPedidoListo(evento));
    const id = evento.payload.pedido_id;
    // Mientras espera, sigue conectado (si no, a los 400 ms ya se lo quitarían).
    await esperarHasta(async () => {
      await ubicar(quien, A_300_M);
      const p = (await miAsignacion(quien)).body.pedido;
      return p?.pedido_id === id && (!listo || p.listo_para_retirar) ? true : undefined;
    });
    return id;
  }

  it('si deja de mandar su ubicación sin haber retirado, el pedido pasa al siguiente repartidor conectado', async () => {
    const seFue = randomUUID();
    const otro = randomUUID();
    const pedidoId = await pedidoAsignadoA(seFue, true);

    // seFue no vuelve a mandar su ubicación; otro sí, cada 100 ms.
    const asignado = await esperarHasta(async () => {
      await ubicar(otro, A_1200_M);
      const s = (await seguimiento(pedidoId)).body;
      return s.repartidor?.repartidor_id === otro ? s : undefined;
    });

    expect(asignado.estado).toBe('ASIGNADO');
    const suyo = (await miAsignacion(otro)).body.pedido;
    expect(suyo).toMatchObject({ pedido_id: pedidoId, listo_para_retirar: true });
    // El que se fue ya no lo tiene, y si vuelve no puede retirarlo.
    expect((await miAsignacion(seFue)).body.pedido).toBeNull();
    expect((await retirar(pedidoId, seFue)).status).toBe(404);
    expect((await retirar(pedidoId, otro)).status).toBe(204);
    // Cada asignación sale como un pedido.asignado.v1: notificaciones le avisa al repartidor nuevo (v0.6.0).
    await esperarHasta(() => (bus.delPedido(pedidoId).length === 2 ? true : undefined));
    expect(bus.delPedido(pedidoId).map((e) => e.payload.repartidor_id)).toEqual([seFue, otro]);
  });

  it('sin nadie más conectado, el pedido queda esperando en la fila y se asigna al primero que aparezca', async () => {
    const seFue = randomUUID();
    const pedidoId = await pedidoAsignadoA(seFue);

    await esperarHasta(async () => ((await seguimiento(pedidoId)).body.estado === 'BUSCANDO_REPARTIDOR' ? true : undefined));
    expect((await seguimiento(pedidoId)).body.repartidor).toBeNull();

    const nuevo = randomUUID();
    await ubicar(nuevo, A_1200_M);
    expect((await miAsignacion(nuevo)).body.pedido?.pedido_id).toBe(pedidoId);
  });

  it('un pedido que ya retiró (EN_CAMINO) no se reasigna aunque se desconecte: la comida la tiene él', async () => {
    const lleva = randomUUID();
    const pedidoId = await pedidoAsignadoA(lleva, true);
    expect((await retirar(pedidoId, lleva)).status).toBe(204);

    await dormir(ACTIVIDAD_MS * 3);
    await ubicar(randomUUID(), A_1200_M);

    expect((await seguimiento(pedidoId)).body).toMatchObject({ estado: 'EN_CAMINO', repartidor: { repartidor_id: lleva } });
    expect((await miAsignacion(lleva)).body.pedido?.pedido_id).toBe(pedidoId);
  });

  it('un repartidor conectado no pierde su pedido aunque tarde en retirarlo', async () => {
    const atento = randomUUID();
    const pedidoId = await pedidoAsignadoA(atento);

    for (let i = 0; i < 8; i++) {
      await ubicar(atento, A_300_M);
      await dormir(150);
    }

    expect((await seguimiento(pedidoId)).body.repartidor?.repartidor_id).toBe(atento);
  });
});
