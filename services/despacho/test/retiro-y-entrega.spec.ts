// Retiro y entrega (contracts/api/despacho.openapi.yaml v0.2.0 y contracts/events/despacho.asyncapi.yaml v0.3.0):
// el repartidor retira solo lo que el comercio marcó listo, entrega solo lo que retiró, y despacho avisa cada
// paso con un evento que sale de su outbox en Redis.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, contratoApi, contratoEventos } from '@delivery/shared';
import {
  A_1200_M,
  A_300_M,
  bearer,
  conectarRabbit,
  esperarHasta,
  eventoPedidoCancelado,
  eventoPedidoConfirmado,
  eventoPedidoListo,
  OBELISCO,
  publicar,
  startApp,
  testRedis,
} from './support/helpers';

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('retiro y entrega', () => {
  let app: INestApplication;
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  let bus: BusDePrueba;
  const api = contratoApi('despacho.openapi.yaml');
  const eventos = contratoEventos('despacho.asyncapi.yaml');
  const admin = bearer(randomUUID(), 'ADMIN');

  beforeAll(async () => {
    app = await startApp();
    redis = testRedis();
    rabbit = await conectarRabbit();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.retirado.v1', 'pedido.entregado.v1', 'pedido.asignado.v1');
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
  const paso = (pedidoId: string, que: 'retirado' | 'entregado', repartidor: string, rol: 'REPARTIDOR' | 'CLIENTE' = 'REPARTIDOR') =>
    http().put(`/pedidos/${pedidoId}/${que}`).set('Authorization', bearer(repartidor, rol));

  const esperarEstado = (pedidoId: string, estado: string) =>
    esperarHasta(async () => {
      const res = await seguimiento(pedidoId);
      return res.status === 200 && res.body.estado === estado ? res.body : undefined;
    });

  /** Un pedido pagado asignado a un repartidor que está a 300 m. */
  async function asignado() {
    const repartidor = randomUUID();
    await ubicar(repartidor, A_300_M);
    const confirmado = eventoPedidoConfirmado(OBELISCO);
    await publicar(rabbit.canal, confirmado);
    await esperarEstado(confirmado.payload.pedido_id, 'ASIGNADO');
    return { confirmado, pedidoId: confirmado.payload.pedido_id, repartidor };
  }

  async function listo() {
    const a = await asignado();
    await publicar(rabbit.canal, eventoPedidoListo(a.confirmado));
    await esperarHasta(async () => ((await miAsignacion(a.repartidor)).body.pedido?.listo_para_retirar ? true : undefined));
    return a;
  }

  describe('pedido.asignado.v1 (v0.6.0)', () => {
    it('al asignar el pedido publica pedido.asignado.v1 con el repartidor, una sola vez', async () => {
      const { pedidoId, repartidor } = await asignado();

      const evento = await bus.esperar((e) => e.event_type === 'pedido.asignado.v1' && e.payload.pedido_id === pedidoId);
      expect(eventos.validar('PedidoAsignadoEvento', evento)).toEqual({ ok: true });
      expect(evento.payload).toMatchObject({ pedido_id: pedidoId, repartidor_id: repartidor });
      await dormir(400);
      expect(bus.delPedido(pedidoId).filter((e) => e.event_type === 'pedido.asignado.v1')).toHaveLength(1);
    });
  });

  describe('GET /repartidores/me/asignacion', () => {
    it('dice en qué paso está el pedido y si el comercio ya lo tiene listo', async () => {
      const { confirmado, repartidor } = await asignado();

      const antes = await miAsignacion(repartidor);
      expect(api.validar('MiAsignacion', antes.body)).toEqual({ ok: true });
      expect(antes.body.pedido).toMatchObject({ estado: 'ASIGNADO', listo_para_retirar: false });

      await publicar(rabbit.canal, eventoPedidoListo(confirmado));

      const despues = await esperarHasta(async () => {
        const res = await miAsignacion(repartidor);
        return res.body.pedido?.listo_para_retirar ? res.body : undefined;
      });
      expect(despues.pedido.estado).toBe('ASIGNADO');
    });
  });

  describe('PUT /pedidos/{id}/retirado', () => {
    it('antes de que el comercio lo marque listo → 409 y no publica nada', async () => {
      const { pedidoId, repartidor } = await asignado();

      const res = await paso(pedidoId, 'retirado', repartidor);

      expect(res.status).toBe(409);
      expect(api.validar('Problema', res.body)).toEqual({ ok: true });
      await dormir(400);
      expect(bus.delPedido(pedidoId).filter((e) => e.event_type === 'pedido.retirado.v1')).toHaveLength(0);
    });

    it('con el pedido listo → 204, EN_CAMINO con ETA y publica pedido.retirado.v1 (una sola vez aunque se repita)', async () => {
      const { pedidoId, repartidor } = await listo();

      expect((await paso(pedidoId, 'retirado', repartidor)).status).toBe(204);
      expect((await paso(pedidoId, 'retirado', repartidor)).status).toBe(204);

      const s = (await seguimiento(pedidoId)).body;
      expect(api.validar('Seguimiento', s)).toEqual({ ok: true });
      expect(s).toMatchObject({ estado: 'EN_CAMINO', repartidor: { repartidor_id: repartidor } });
      expect(s.eta).not.toBeNull();
      expect((await miAsignacion(repartidor)).body.pedido).toMatchObject({ pedido_id: pedidoId, estado: 'EN_CAMINO' });

      const evento = await bus.esperar((e) => e.event_type === 'pedido.retirado.v1' && e.payload.pedido_id === pedidoId);
      expect(eventos.validar('PedidoRetiradoEvento', evento)).toEqual({ ok: true });
      expect(evento.payload.repartidor_id).toBe(repartidor);
      await dormir(400);
      expect(bus.delPedido(pedidoId).filter((e) => e.event_type === 'pedido.retirado.v1')).toHaveLength(1);
    });

    it('otro repartidor → 404; un CLIENTE → 403; id inválido → 400', async () => {
      const { pedidoId } = await listo();

      expect((await paso(pedidoId, 'retirado', randomUUID())).status).toBe(404);
      expect((await paso(pedidoId, 'retirado', randomUUID(), 'CLIENTE')).status).toBe(403);
      expect((await paso('no-es-un-uuid', 'retirado', randomUUID())).status).toBe(400);
    });
  });

  describe('PUT /pedidos/{id}/entregado', () => {
    it('sin haberlo retirado → 409 (no se puede saltar un paso)', async () => {
      const { pedidoId, repartidor } = await listo();

      expect((await paso(pedidoId, 'entregado', repartidor)).status).toBe(409);
      expect((await seguimiento(pedidoId)).body.estado).toBe('ASIGNADO');
    });

    it('después de retirarlo → 204, ENTREGADO, publica pedido.entregado.v1 y el repartidor toma el siguiente pedido', async () => {
      const { pedidoId, repartidor } = await listo();
      const siguiente = eventoPedidoConfirmado(OBELISCO);
      await publicar(rabbit.canal, siguiente);
      await esperarEstado(siguiente.payload.pedido_id, 'BUSCANDO_REPARTIDOR');
      await paso(pedidoId, 'retirado', repartidor).expect(204);

      expect((await paso(pedidoId, 'entregado', repartidor)).status).toBe(204);
      expect((await paso(pedidoId, 'entregado', repartidor)).status).toBe(204);

      expect((await seguimiento(pedidoId)).body).toMatchObject({ estado: 'ENTREGADO', eta: null });
      const evento = await bus.esperar((e) => e.event_type === 'pedido.entregado.v1' && e.payload.pedido_id === pedidoId);
      expect(eventos.validar('PedidoEntregadoEvento', evento)).toEqual({ ok: true });
      const s = await esperarEstado(siguiente.payload.pedido_id, 'ASIGNADO');
      expect(s.repartidor.repartidor_id).toBe(repartidor);
      await dormir(400);
      expect(bus.delPedido(pedidoId).map((e) => e.event_type)).toEqual(['pedido.asignado.v1', 'pedido.retirado.v1', 'pedido.entregado.v1']);
    });
  });

  describe('pedido.cancelado.v1 (el comercio rechazó el pedido)', () => {
    it('un pedido asignado queda CANCELADO y su repartidor libre toma el siguiente', async () => {
      const { confirmado, pedidoId, repartidor } = await asignado();
      const siguiente = eventoPedidoConfirmado(OBELISCO);
      await publicar(rabbit.canal, siguiente);
      await esperarEstado(siguiente.payload.pedido_id, 'BUSCANDO_REPARTIDOR');

      await publicar(rabbit.canal, eventoPedidoCancelado(confirmado));

      const s = await esperarEstado(pedidoId, 'CANCELADO');
      expect(api.validar('Seguimiento', s)).toEqual({ ok: true });
      expect(s.eta).toBeNull();
      const otro = await esperarEstado(siguiente.payload.pedido_id, 'ASIGNADO');
      expect(otro.repartidor.repartidor_id).toBe(repartidor);
      expect((await paso(pedidoId, 'retirado', repartidor)).status).toBe(404);
    });

    it('si la cancelación llega antes que la confirmación, queda una lápida y el pedido nunca se asigna', async () => {
      const repartidor = randomUUID();
      await ubicar(repartidor, A_1200_M);
      const confirmado = eventoPedidoConfirmado(OBELISCO);

      await publicar(rabbit.canal, eventoPedidoCancelado(confirmado));
      await esperarEstado(confirmado.payload.pedido_id, 'CANCELADO');
      await publicar(rabbit.canal, confirmado);
      await dormir(600);

      expect((await seguimiento(confirmado.payload.pedido_id)).body.estado).toBe('CANCELADO');
      expect((await miAsignacion(repartidor)).body).toEqual({ pedido: null });
      expect(await redis.pttl(`despacho:pedido:${confirmado.payload.pedido_id}`)).toBeGreaterThan(0);
    });

    it('un pedido que ya va en camino no se cancela', async () => {
      const { confirmado, pedidoId, repartidor } = await listo();
      await paso(pedidoId, 'retirado', repartidor).expect(204);

      await publicar(rabbit.canal, eventoPedidoCancelado(confirmado));
      await dormir(600);

      expect((await seguimiento(pedidoId)).body.estado).toBe('EN_CAMINO');
    });
  });
});
