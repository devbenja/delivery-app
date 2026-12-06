// Ubicaciones de repartidores y comercios, y búsqueda de cercanos (contracts/api/despacho.openapi.yaml).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { A_1200_M, A_300_M, A_8_KM, bearer, OBELISCO, startApp, testRedis } from './support/helpers';

describe('ubicaciones', () => {
  let app: INestApplication;
  let redis: Redis;
  const contrato = contratoApi('despacho.openapi.yaml');
  const admin = bearer(randomUUID(), 'ADMIN');

  beforeAll(async () => {
    // Desconexión rápida (800 ms) para poder probar que un repartidor "mudo" deja de aparecer.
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
    http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(punto);
  const cercanos = (query: string) => http().get(`/repartidores/cercanos?${query}`).set('Authorization', admin);

  const esperarProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('PUT /repartidores/me/ubicacion', () => {
    it('guarda la ubicación (204) y el repartidor aparece entre los cercanos', async () => {
      const repartidor = randomUUID();

      expect((await ubicar(repartidor, A_300_M)).status).toBe(204);

      const res = await cercanos(`lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`);
      expect(res.status).toBe(200);
      expect(contrato.validar('ListaCercanos', res.body)).toEqual({ ok: true });
      expect(res.body.repartidores).toEqual([
        expect.objectContaining({ repartidor_id: repartidor, ocupado: false, distancia_m: expect.any(Number) }),
      ]);
      expect(res.body.repartidores[0].distancia_m).toBeGreaterThan(250);
      expect(res.body.repartidores[0].distancia_m).toBeLessThan(350);
    });

    it.each([
      ['lat', { lat: 91, lng: 0 }],
      ['lng', { lat: 0, lng: -181 }],
      ['lat', { lng: 0 }],
      ['sobra', { lat: 0, lng: 0, sobra: 1 }],
    ])('rechaza coordenadas inválidas con 400 (campo %s)', async (campo, cuerpo) => {
      const res = await ubicar(randomUUID(), cuerpo);

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo })]));
    });

    it('solo un REPARTIDOR puede informar su ubicación (403)', async () => {
      const res = await http().put('/repartidores/me/ubicacion').set('Authorization', bearer(randomUUID(), 'CLIENTE')).send(OBELISCO);

      esperarProblema(res, 403);
    });

    it('sin token responde 401', async () => {
      esperarProblema(await http().put('/repartidores/me/ubicacion').send(OBELISCO), 401);
    });
  });

  describe('GET /repartidores/cercanos', () => {
    it('ordena del más cercano al más lejano y respeta el radio y el límite', async () => {
      const cerca = randomUUID();
      const medio = randomUUID();
      const lejos = randomUUID();
      await ubicar(lejos, A_8_KM);
      await ubicar(medio, A_1200_M);
      await ubicar(cerca, A_300_M);

      const res = await cercanos(`lat=${OBELISCO.lat}&lng=${OBELISCO.lng}&radio_m=3000`);
      expect(res.body.repartidores.map((r: { repartidor_id: string }) => r.repartidor_id)).toEqual([cerca, medio]);

      const uno = await cercanos(`lat=${OBELISCO.lat}&lng=${OBELISCO.lng}&radio_m=10000&limite=1`);
      expect(uno.body.repartidores.map((r: { repartidor_id: string }) => r.repartidor_id)).toEqual([cerca]);
    });

    it('un repartidor que dejó de mandar su ubicación ya no aparece', async () => {
      await ubicar(randomUUID(), A_300_M);

      await new Promise((r) => setTimeout(r, 1_000));

      expect((await cercanos(`lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`)).body.repartidores).toEqual([]);
    });

    it.each([
      ['lat', 'lng=-58.38'],
      ['lat', 'lat=abc&lng=-58.38'],
      ['radio_m', 'lat=-34.6&lng=-58.38&radio_m=50'],
      ['limite', 'lat=-34.6&lng=-58.38&limite=51'],
    ])('rechaza %s inválido con 400 (%s)', async (campo, query) => {
      const res = await cercanos(query);

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo })]));
    });

    it('solo ADMIN puede buscar repartidores (403)', async () => {
      const res = await http()
        .get(`/repartidores/cercanos?lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`)
        .set('Authorization', bearer(randomUUID(), 'COMERCIO'));

      esperarProblema(res, 403);
    });
  });

  describe('PUT /comercios/me/ubicacion', () => {
    it('un COMERCIO guarda su ubicación (204)', async () => {
      const res = await http().put('/comercios/me/ubicacion').set('Authorization', bearer(randomUUID(), 'COMERCIO')).send(A_300_M);

      expect(res.status).toBe(204);
    });

    it('otro rol no puede (403) y las coordenadas se validan (400)', async () => {
      esperarProblema(await http().put('/comercios/me/ubicacion').set('Authorization', bearer(randomUUID(), 'REPARTIDOR')).send(A_300_M), 403);
      esperarProblema(await http().put('/comercios/me/ubicacion').set('Authorization', bearer(randomUUID(), 'COMERCIO')).send({ lat: 'x' }), 400);
    });
  });
});
