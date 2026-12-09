// La outbox de despacho vive en Redis (contracts/events/despacho.asyncapi.yaml v0.3.0, sección 3): el cambio de
// estado y su evento se escriben juntos, y el evento sale aunque el servicio se caiga antes de publicarlo.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba } from '@delivery/shared';
import { A_300_M, bearer, conectarRabbit, esperarHasta, eventoPedidoConfirmado, eventoPedidoListo, OBELISCO, publicar, startApp, testRedis } from './support/helpers';

describe('outbox en Redis', () => {
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  let bus: BusDePrueba;

  beforeAll(async () => {
    redis = testRedis();
    rabbit = await conectarRabbit();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('pedido.retirado.v1');
  });
  beforeEach(() => redis.flushdb());
  afterAll(async () => {
    await bus?.cerrar();
    await rabbit?.conexion.close();
    redis?.disconnect();
  });

  it('si el servicio no llega a publicar, el evento espera en la lista y sale cuando vuelve a arrancar', async () => {
    // Una instancia "que se cae antes de publicar": su trabajador de la outbox está apagado.
    const caida: INestApplication = await startApp({ outboxHabilitada: false });
    const repartidor = randomUUID();
    const confirmado = eventoPedidoConfirmado(OBELISCO);
    const pedidoId = confirmado.payload.pedido_id;
    try {
      const http = () => request(caida.getHttpServer());
      await http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(A_300_M).expect(204);
      await publicar(rabbit.canal, confirmado);
      await publicar(rabbit.canal, eventoPedidoListo(confirmado));
      await esperarHasta(async () => {
        const res = await http().get('/repartidores/me/asignacion').set('Authorization', bearer(repartidor, 'REPARTIDOR'));
        return res.body.pedido?.listo_para_retirar ? true : undefined;
      });

      await http().put(`/pedidos/${pedidoId}/retirado`).set('Authorization', bearer(repartidor, 'REPARTIDOR')).expect(204);

      // El estado cambió y el evento quedó guardado al lado, en la misma operación atómica.
      expect(await redis.hget(`despacho:pedido:${pedidoId}`, 'estado')).toBe('EN_CAMINO');
      const pendientes = (await redis.lrange('despacho:outbox', 0, -1)).map((e) => JSON.parse(e));
      // Dos: la asignación (v0.6.0) y el retiro, en el orden en que pasaron.
      expect(pendientes.map((p) => p.payload.event_type)).toEqual(['pedido.asignado.v1', 'pedido.retirado.v1']);
      expect(pendientes[1].payload).toMatchObject({ event_type: 'pedido.retirado.v1', payload: { pedido_id: pedidoId } });
      await new Promise((r) => setTimeout(r, 400));
      expect(bus.delPedido(pedidoId)).toHaveLength(0);
    } finally {
      await caida.close();
    }

    // "Vuelve a arrancar": esta vez con el trabajador encendido.
    const nueva = await startApp();
    try {
      const evento = await bus.esperar((e) => e.payload.pedido_id === pedidoId);
      expect(evento.payload.repartidor_id).toBe(repartidor);
      await esperarHasta(async () => ((await redis.llen('despacho:outbox')) === 0 ? true : undefined));
    } finally {
      await nueva.close();
    }
  });
});
