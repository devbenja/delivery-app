// Seguimiento de un pedido: quién puede verlo y cómo se calcula la ETA (OSRM o estimada).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import {
  A_1200_M,
  bearer,
  conectarRabbit,
  esperarHasta,
  eventoPedidoConfirmado,
  OBELISCO,
  OsrmFalso,
  publicar,
  startApp,
  testRedis,
} from './support/helpers';

describe('seguimiento', () => {
  let app: INestApplication;
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  let osrm: OsrmFalso;
  const contrato = contratoApi('despacho.openapi.yaml');

  beforeAll(async () => {
    osrm = await new OsrmFalso().iniciar();
    app = await startApp({ osrmUrl: osrm.url, osrmPausaMs: 1_000 });
    redis = testRedis();
    rabbit = await conectarRabbit();
  });
  beforeEach(async () => {
    await redis.flushdb();
    osrm.modo = 'ok';
    osrm.consultas.length = 0;
    // Deja pasar la pausa de OSRM que haya dejado el test anterior.
    await new Promise((r) => setTimeout(r, 1_100));
  });
  afterAll(async () => {
    await rabbit?.conexion.close();
    redis?.disconnect();
    await app?.close();
    await osrm?.detener();
  });

  const http = () => request(app.getHttpServer());

  /** Crea un pedido de `cliente` y espera a que se asigne a `repartidor`, que está a 1,2 km. */
  async function pedidoAsignado(cliente = randomUUID(), repartidor = randomUUID()) {
    await http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(A_1200_M);
    const evento = eventoPedidoConfirmado(OBELISCO, { clienteId: cliente });
    await publicar(rabbit.canal, evento);
    const pedidoId = evento.payload.pedido_id;
    await esperarHasta(async () => {
      const res = await http().get(`/pedidos/${pedidoId}/seguimiento`).set('Authorization', bearer(cliente, 'CLIENTE'));
      return res.body.estado === 'ASIGNADO' ? true : undefined;
    });
    return { pedidoId, cliente, repartidor };
  }

  const ver = (pedidoId: string, auth: string) => http().get(`/pedidos/${pedidoId}/seguimiento`).set('Authorization', auth);

  describe('quién puede verlo', () => {
    it('el cliente dueño, el repartidor asignado y un ADMIN', async () => {
      const { pedidoId, cliente, repartidor } = await pedidoAsignado();

      for (const auth of [bearer(cliente, 'CLIENTE'), bearer(repartidor, 'REPARTIDOR'), bearer(randomUUID(), 'ADMIN')]) {
        const res = await ver(pedidoId, auth);
        expect(res.status).toBe(200);
        expect(contrato.validar('Seguimiento', res.body)).toEqual({ ok: true });
      }
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'COMERCIO'] as const)('otro %s recibe 404, como si no existiera', async (rol) => {
      const { pedidoId } = await pedidoAsignado();

      const res = await ver(pedidoId, bearer(randomUUID(), rol));

      expect(res.status).toBe(404);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
    });

    it('un pedido que despacho no conoce → 404; un id inválido → 400; sin token → 401', async () => {
      expect((await ver(randomUUID(), bearer(randomUUID(), 'ADMIN'))).status).toBe(404);
      const invalido = await ver('no-es-uuid', bearer(randomUUID(), 'ADMIN'));
      expect(invalido.status).toBe(400);
      expect(invalido.body.errores).toEqual([expect.objectContaining({ campo: 'pedidoId' })]);
      expect((await http().get(`/pedidos/${randomUUID()}/seguimiento`)).status).toBe(401);
    });
  });

  describe('ETA', () => {
    it('con OSRM: usa la ruta por calles, consultando lng,lat del repartidor hacia la entrega', async () => {
      const { pedidoId, cliente } = await pedidoAsignado();

      const res = await ver(pedidoId, bearer(cliente, 'CLIENTE'));

      expect(res.body.eta).toEqual({ distancia_m: 1835, duracion_s: 412, fuente: 'OSRM' });
      expect(osrm.consultas.at(-1)).toMatch(
        new RegExp(`^/route/v1/driving/${A_1200_M.lng},${A_1200_M.lat};${OBELISCO.lng},${OBELISCO.lat}\\?`),
      );
    });

    it('si OSRM falla, estima en línea recta y no lo vuelve a consultar durante la pausa', async () => {
      const { pedidoId, cliente } = await pedidoAsignado();
      osrm.modo = 'error';

      const primera = await ver(pedidoId, bearer(cliente, 'CLIENTE'));
      const consultasTrasFallar = osrm.consultas.length;
      const segunda = await ver(pedidoId, bearer(cliente, 'CLIENTE'));

      expect(primera.body.eta).toMatchObject({ fuente: 'ESTIMADA' });
      // Línea recta entre A_1200_M y el Obelisco: ~1200 m.
      expect(primera.body.eta.distancia_m).toBeGreaterThan(1100);
      expect(primera.body.eta.distancia_m).toBeLessThan(1300);
      expect(primera.body.eta.duracion_s).toBeGreaterThan(0);
      expect(segunda.body.eta.fuente).toBe('ESTIMADA');
      expect(osrm.consultas).toHaveLength(consultasTrasFallar);
    });

    it('si OSRM tarda más que el límite, no demora la respuesta: estima', async () => {
      const { pedidoId, cliente } = await pedidoAsignado();
      osrm.modo = 'lento';

      const inicio = Date.now();
      const res = await ver(pedidoId, bearer(cliente, 'CLIENTE'));

      expect(res.body.eta.fuente).toBe('ESTIMADA');
      expect(Date.now() - inicio).toBeLessThan(1_000);
    });

    it('pasada la pausa, vuelve a probar OSRM', async () => {
      const { pedidoId, cliente } = await pedidoAsignado();
      osrm.modo = 'error';
      await ver(pedidoId, bearer(cliente, 'CLIENTE'));
      osrm.modo = 'ok';

      await new Promise((r) => setTimeout(r, 1_100));
      const res = await ver(pedidoId, bearer(cliente, 'CLIENTE'));

      expect(res.body.eta.fuente).toBe('OSRM');
    });
  });
});
