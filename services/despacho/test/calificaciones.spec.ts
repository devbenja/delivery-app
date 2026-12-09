// El promedio de estrellas de cada repartidor (contracts/api/despacho.openapi.yaml v0.6.0 y
// contracts/events/despacho.asyncapi.yaml v0.7.0, docs/adr/016-calificaciones-y-propinas.md): despacho lo suma en
// Redis con cada pedido.calificado.v1, una sola vez por pedido, y lo muestra en el seguimiento.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi, contratoEventos } from '@delivery/shared';
import {
  A_1200_M,
  bearer,
  COLA_DLQ,
  conectarRabbit,
  esperarHasta,
  eventoPedidoCalificado,
  eventoPedidoConfirmado,
  OBELISCO,
  publicar,
  startApp,
  testRedis,
} from './support/helpers';

const contrato = contratoApi('despacho.openapi.yaml');
const pedidos = contratoEventos('pedidos.asyncapi.yaml');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Calificación de los repartidores (v0.6.0)', () => {
  let app: INestApplication;
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };

  beforeAll(async () => {
    app = await startApp();
    redis = testRedis();
    rabbit = await conectarRabbit();
  });
  afterAll(async () => {
    await rabbit?.conexion.close();
    redis?.disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const miCalificacion = async (repartidor: string) => {
    const res = await http().get('/repartidores/me/calificacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).expect(200);
    expect(contrato.validar('MiCalificacion', res.body)).toEqual({ ok: true });
    return res.body as { promedio: number | null; cantidad: number };
  };
  const esperarCantidad = (repartidor: string, cantidad: number) =>
    esperarHasta(async () => ((await miCalificacion(repartidor)).cantidad === cantidad ? true : undefined), 8_000);
  async function calificar(repartidor: string, estrellas: number, pedidoId?: string) {
    const evento = eventoPedidoCalificado(repartidor, estrellas, pedidoId);
    expect(pedidos.validar('PedidoCalificadoEvento', evento)).toEqual({ ok: true });
    await publicar(rabbit.canal, evento);
  }

  it('sin calificaciones: promedio null y cantidad 0', async () => {
    expect(await miCalificacion(randomUUID())).toEqual({ promedio: null, cantidad: 0 });
  });

  it('suma cada calificación: 5, 5 y 4 → 4.7 de 3', async () => {
    const repartidor = randomUUID();
    for (const e of [5, 5, 4]) await calificar(repartidor, e);
    await esperarCantidad(repartidor, 3);
    expect(await miCalificacion(repartidor)).toEqual({ promedio: 4.7, cantidad: 3 });
  });

  it('el mismo pedido dos veces (evento repetido, otro event_id) cuenta una sola vez', async () => {
    const repartidor = randomUUID();
    const pedido = randomUUID();
    await calificar(repartidor, 1, pedido);
    await calificar(repartidor, 1, pedido);
    await calificar(repartidor, 3);
    await esperarCantidad(repartidor, 2);
    await dormir(400);
    expect(await miCalificacion(repartidor)).toEqual({ promedio: 2, cantidad: 2 });
  });

  it('muchas a la vez: no se pierde ninguna', async () => {
    const repartidor = randomUUID();
    await Promise.all(Array.from({ length: 20 }, (_, i) => calificar(repartidor, (i % 5) + 1)));
    await esperarCantidad(repartidor, 20);
    expect((await miCalificacion(repartidor)).promedio).toBe(3);
  });

  it('un evento fuera de contrato (0 estrellas) va a la DLQ y no suma', async () => {
    const repartidor = randomUUID();
    await calificar(repartidor, 4);
    await esperarCantidad(repartidor, 1);
    const antes = (await rabbit.canal.checkQueue(COLA_DLQ)).messageCount;

    await publicar(rabbit.canal, eventoPedidoCalificado(repartidor, 0));

    await esperarHasta(async () => ((await rabbit.canal.checkQueue(COLA_DLQ)).messageCount === antes + 1 ? true : undefined), 8_000);
    expect(await miCalificacion(repartidor)).toEqual({ promedio: 4, cantidad: 1 });
  });

  it('solo un REPARTIDOR consulta la suya → los demás roles 403', async () => {
    for (const rol of ['CLIENTE', 'COMERCIO', 'ADMIN'] as const) {
      await http().get('/repartidores/me/calificacion').set('Authorization', bearer(randomUUID(), rol)).expect(403);
    }
  });

  describe('en el seguimiento del cliente', () => {
    async function pedidoAsignado(repartidor: string) {
      const cliente = randomUUID();
      await http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(A_1200_M).expect(204);
      const evento = eventoPedidoConfirmado(OBELISCO, { clienteId: cliente });
      await publicar(rabbit.canal, evento);
      const pedidoId = evento.payload.pedido_id;
      const ver = () => http().get(`/pedidos/${pedidoId}/seguimiento`).set('Authorization', bearer(cliente, 'CLIENTE'));
      await esperarHasta(async () => ((await ver()).body.estado === 'ASIGNADO' ? true : undefined));
      return ver;
    }

    it('trae calificacion_repartidor con el promedio del repartidor asignado', async () => {
      const repartidor = randomUUID();
      for (const e of [5, 4]) await calificar(repartidor, e);
      await esperarCantidad(repartidor, 2);

      const res = await (await pedidoAsignado(repartidor))();

      expect(contrato.validar('Seguimiento', res.body)).toEqual({ ok: true });
      expect(res.body.calificacion_repartidor).toEqual({ promedio: 4.5, cantidad: 2 });
    });

    it('null si el repartidor todavía no tiene calificaciones', async () => {
      const res = await (await pedidoAsignado(randomUUID()))();
      expect(contrato.validar('Seguimiento', res.body)).toEqual({ ok: true });
      expect(res.body.calificacion_repartidor).toBeNull();
    });
  });
});
