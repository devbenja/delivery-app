// Repartidores conectados para el mapa del panel de administración (contracts/api/despacho.openapi.yaml v0.5.0).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { A_300_M, A_8_KM, bearer, startApp, testRedis } from './support/helpers';

describe('GET /repartidores/conectados', () => {
  let app: INestApplication;
  let redis: Redis;
  const contrato = contratoApi('despacho.openapi.yaml');
  const admin = bearer(randomUUID(), 'ADMIN');

  beforeAll(async () => {
    app = await startApp({ actividadMs: 800 });
    redis = testRedis();
  });
  beforeEach(() => redis.flushdb());
  afterAll(async () => {
    redis?.disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const ubicar = (repartidor: string, punto: object) =>
    http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(punto).expect(204);
  const conectados = (token = admin) => http().get('/repartidores/conectados').set('Authorization', token);

  it('lista a todos los conectados, estén donde estén, ordenados por id y según el contrato', async () => {
    const [a, b] = [randomUUID(), randomUUID()].sort();
    await ubicar(b, A_8_KM);
    await ubicar(a, A_300_M);

    const res = await conectados().expect(200);

    expect(contrato.validar('ListaConectados', res.body)).toEqual({ ok: true });
    expect(res.body.repartidores).toEqual([
      { repartidor_id: a, lat: A_300_M.lat, lng: A_300_M.lng, actualizado_en: expect.any(String), ocupado: false, pedido_id: null },
      { repartidor_id: b, lat: A_8_KM.lat, lng: A_8_KM.lng, actualizado_en: expect.any(String), ocupado: false, pedido_id: null },
    ]);
  });

  it('muestra el pedido que lleva el repartidor ocupado', async () => {
    const repartidor = randomUUID();
    const pedido = randomUUID();
    await ubicar(repartidor, A_300_M);
    await redis.set(`despacho:repartidor:${repartidor}:pedido`, pedido);

    const res = await conectados().expect(200);

    expect(res.body.repartidores[0]).toMatchObject({ repartidor_id: repartidor, ocupado: true, pedido_id: pedido });
  });

  it('el que dejó de mandar su ubicación ya no aparece', async () => {
    await ubicar(randomUUID(), A_300_M);
    await new Promise((r) => setTimeout(r, 1_000));

    expect((await conectados().expect(200)).body.repartidores).toEqual([]);
  });

  it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR'] as const)('solo ADMIN: %s → 403', async (rol) => {
    expect((await conectados(bearer(randomUUID(), rol))).status).toBe(403);
  });
});
