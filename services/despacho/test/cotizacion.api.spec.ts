// POST /cotizaciones/envio (contracts/api/despacho.openapi.yaml v0.4.0).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi, VerificadorCotizacion } from '@delivery/shared';
import { distanciaLineaRecta } from '../src/despacho/ruteo.service';
import { A_1200_M, bearer, clavesCotizacion, OBELISCO, OsrmFalso, startApp, testRedis } from './support/helpers';

const contrato = contratoApi('despacho.openapi.yaml');
// 20 km al sur del Obelisco (1° de latitud ≈ 111 km): fuera de cobertura aunque OSRM no responda.
const A_20_KM = { lat: -34.7839, lng: -58.3816 };

describe('POST /cotizaciones/envio', () => {
  let app: INestApplication;
  let redis: Redis;
  let osrm: OsrmFalso;
  const verificador = new VerificadorCotizacion(clavesCotizacion.publicKey);
  const comercio = randomUUID();

  beforeAll(async () => {
    osrm = await new OsrmFalso().iniciar();
    app = await startApp({ osrmUrl: osrm.url, osrmPausaMs: 200 });
    redis = testRedis();
  });
  beforeEach(async () => {
    await redis.flushdb();
    osrm.modo = 'ok';
    osrm.consultas.length = 0;
    osrm.ruta = { distance: 1834.6, duration: 412.3 };
    await http().put('/comercios/me/ubicacion').set('Authorization', bearer(comercio, 'COMERCIO')).send(OBELISCO).expect(204);
  });
  afterAll(async () => {
    redis?.disconnect();
    await app?.close();
    await osrm?.detener();
  });

  const http = () => request(app.getHttpServer());
  const cotizar = (cuerpo: object, cliente = randomUUID(), rol: 'CLIENTE' | 'COMERCIO' | 'REPARTIDOR' | 'ADMIN' = 'CLIENTE') =>
    http().post('/cotizaciones/envio').set('Authorization', bearer(cliente, rol)).send(cuerpo);

  it('cotiza por la distancia de ruta de OSRM y devuelve una cotización firmada que vence a los 10 minutos', async () => {
    const cliente = randomUUID();
    const res = await cotizar({ comercio_id: comercio, destino: A_1200_M }, cliente);

    expect(res.status).toBe(201);
    expect(contrato.validar('CotizacionEnvio', res.body)).toEqual({ ok: true });
    expect(res.body).toMatchObject({
      comercio_id: comercio,
      destino: A_1200_M,
      distancia_m: 1835,
      fuente: 'OSRM',
      costo_envio_centavos: 3000,
      moneda: 'NIO',
    });
    expect(Date.parse(res.body.vence_en) - Date.parse(res.body.emitida_en)).toBe(600_000);

    // Lo firmado dice lo mismo que la respuesta, y es de este cliente.
    const claims = await verificador.verificar(res.body.cotizacion);
    expect(claims).toMatchObject({
      sub: cliente,
      comercio_id: comercio,
      destino: A_1200_M,
      distancia_m: 1835,
      costo_envio_centavos: 3000,
      moneda: 'NIO',
    });
    expect(new Date(claims.exp * 1000).toISOString()).toBe(res.body.vence_en);
  });

  it('pregunta a OSRM la ruta del comercio al destino (longitud primero)', async () => {
    await cotizar({ comercio_id: comercio, destino: A_1200_M }).expect(201);

    expect(osrm.consultas.at(-1)).toMatch(`/route/v1/driving/${OBELISCO.lng},${OBELISCO.lat};${A_1200_M.lng},${A_1200_M.lat}`);
  });

  it('más lejos, más caro: 4,3 km de ruta → C$60', async () => {
    osrm.ruta = { distance: 4_300, duration: 900 };

    const res = await cotizar({ comercio_id: comercio, destino: A_1200_M }).expect(201);

    expect(res.body).toMatchObject({ distancia_m: 4_300, costo_envio_centavos: 6_000 });
  });

  it('sin OSRM, estima la ruta como línea recta × 1,4 (fuente ESTIMADA)', async () => {
    osrm.modo = 'error';

    const res = await cotizar({ comercio_id: comercio, destino: A_1200_M }).expect(201);

    const esperada = Math.round(distanciaLineaRecta(OBELISCO, A_1200_M) * 1.4);
    expect(res.body).toMatchObject({ fuente: 'ESTIMADA', distancia_m: esperada, costo_envio_centavos: 3000 });
  });

  it('más de 15 km de ruta: 422, fuera de cobertura', async () => {
    osrm.ruta = { distance: 15_001, duration: 2_400 };

    const res = await cotizar({ comercio_id: comercio, destino: A_20_KM });

    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body.detail).toMatch(/cobertura/);
  });

  it('si el comercio no cargó su ubicación: 422 (no se sabe de dónde sale el pedido)', async () => {
    const res = await cotizar({ comercio_id: randomUUID(), destino: A_1200_M });

    expect(res.status).toBe(422);
    expect(res.body.detail).toMatch(/ubicación/);
    expect(osrm.consultas).toHaveLength(0);
  });

  it('valida el cuerpo contra el contrato: 400', async () => {
    const res = await cotizar({ comercio_id: 'no-es-uuid', destino: { lat: 200, lng: 0 } });

    expect(res.status).toBe(400);
    expect(res.body.errores.map((e: { campo: string }) => e.campo)).toEqual(expect.arrayContaining(['comercio_id', 'destino.lat']));
  });

  it.each(['COMERCIO', 'REPARTIDOR', 'ADMIN'] as const)('solo un cliente cotiza: %s → 403', async (rol) => {
    const res = await cotizar({ comercio_id: comercio, destino: A_1200_M }, randomUUID(), rol);
    expect(res.status).toBe(403);
  });

  it('sin token: 401', async () => {
    await http().post('/cotizaciones/envio').send({ comercio_id: comercio, destino: A_1200_M }).expect(401);
  });
});
