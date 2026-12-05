// Tests de la caché Cache-Aside del menú (contracts/api/catalogo.openapi.yaml, sección "Caché del menú").
// Redis y Postgres son reales: se comprueba de dónde sale cada respuesta, no solo qué responde.
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  bearer,
  claveMenu,
  crearProducto,
  dormir,
  nuevoComercio,
  productoValido,
  REDIS_CAIDO,
  startApp,
  testDb,
  testRedis,
} from './support/helpers';

describe('Caché del menú (Cache-Aside con Redis)', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let redis: Redis;

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
    redis = testRedis();
  });

  afterAll(async () => {
    redis?.disconnect();
    await db?.$disconnect();
    await app?.close();
  });

  const menu = (comercio: string, a: INestApplication = app) => request(a.getHttpServer()).get(`/comercios/${comercio}/productos`);

  async function comercioConMenu() {
    const comercio = nuevoComercio();
    const producto = (await crearProducto(app, comercio)).body;
    return { comercio, producto };
  }

  it('la primera lectura es MISS y deja una copia en Redis que vence en 60 s', async () => {
    const { comercio } = await comercioConMenu();

    const res = await menu(comercio);

    expect(res.status).toBe(200);
    expect(res.headers['x-cache']).toBe('MISS');
    const ttl = await redis.ttl(claveMenu(comercio));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
    expect(JSON.parse((await redis.get(claveMenu(comercio)))!)).toEqual(res.body);
  });

  it('la segunda lectura es HIT y trae lo mismo', async () => {
    const { comercio } = await comercioConMenu();
    const primera = await menu(comercio);

    const segunda = await menu(comercio);

    expect(segunda.headers['x-cache']).toBe('HIT');
    expect(segunda.body).toEqual(primera.body);
  });

  it('un HIT no consulta Postgres: un cambio hecho "por atrás" en la base no se ve hasta invalidar', async () => {
    const { comercio, producto } = await comercioConMenu();
    await menu(comercio); // se llena la caché

    // Cambio directo en la base, sin pasar por la API (no invalida la caché).
    await db.producto.update({ where: { id: producto.id }, data: { precioCentavos: 9999 } });
    const res = await menu(comercio);

    expect(res.headers['x-cache']).toBe('HIT');
    expect(res.body.productos[0].precio_centavos).toBe(1250); // sale de Redis, no de Postgres
  });

  describe('invalidación: cada escritura borra la copia del menú de ese comercio', () => {
    it('POST: la próxima lectura es MISS y ya incluye el producto nuevo', async () => {
      const { comercio } = await comercioConMenu();
      await menu(comercio);

      await crearProducto(app, comercio, productoValido({ nombre: 'Fainá' }));
      const res = await menu(comercio);

      expect(res.headers['x-cache']).toBe('MISS');
      expect(res.body.productos.map((p: { nombre: string }) => p.nombre)).toContain('Fainá');
    });

    it('PATCH: la próxima lectura es MISS y trae el precio nuevo', async () => {
      const { comercio, producto } = await comercioConMenu();
      await menu(comercio);

      await request(app.getHttpServer()).patch(`/productos/${producto.id}`).set('Authorization', bearer(comercio)).send({ precio_centavos: 1400 });
      const res = await menu(comercio);

      expect(res.headers['x-cache']).toBe('MISS');
      expect(res.body.productos[0].precio_centavos).toBe(1400);
    });

    it('DELETE: la próxima lectura es MISS y el producto ya no está', async () => {
      const { comercio, producto } = await comercioConMenu();
      await menu(comercio);

      await request(app.getHttpServer()).delete(`/productos/${producto.id}`).set('Authorization', bearer(comercio));
      const res = await menu(comercio);

      expect(res.headers['x-cache']).toBe('MISS');
      expect(res.body.productos).toEqual([]);
    });

    it('una escritura que falla (producto ajeno) no borra la caché de nadie', async () => {
      const { comercio, producto } = await comercioConMenu();
      await menu(comercio);

      await request(app.getHttpServer()).patch(`/productos/${producto.id}`).set('Authorization', bearer(nuevoComercio())).send({ stock: 0 });

      expect((await menu(comercio)).headers['x-cache']).toBe('HIT');
    });

    it('cambiar el menú de un comercio no borra la caché de otro', async () => {
      const a = await comercioConMenu();
      const b = await comercioConMenu();
      await menu(a.comercio);
      await menu(b.comercio);

      await crearProducto(app, a.comercio, productoValido({ nombre: 'Otra pizza' }));

      expect((await menu(b.comercio)).headers['x-cache']).toBe('HIT');
    });
  });

  it('al vencer la copia, la siguiente lectura vuelve a Postgres (MISS)', async () => {
    const appTtlCorto = await startApp({ menuTtlSegundos: 1 });
    try {
      const { comercio } = await comercioConMenu();
      await menu(comercio, appTtlCorto);
      expect((await menu(comercio, appTtlCorto)).headers['x-cache']).toBe('HIT');

      await dormir(1_200);

      expect((await menu(comercio, appTtlCorto)).headers['x-cache']).toBe('MISS');
    } finally {
      await appTtlCorto.close();
    }
  });

  describe('con Redis caído', () => {
    let appSinRedis: INestApplication;

    beforeAll(async () => {
      appSinRedis = await startApp({ redisUrl: REDIS_CAIDO });
    });

    afterAll(async () => {
      await appSinRedis?.close();
    });

    it('el menú se sirve igual desde Postgres (BYPASS) y rápido', async () => {
      const { comercio } = await comercioConMenu();
      const inicio = Date.now();

      const res = await menu(comercio, appSinRedis);

      expect(res.status).toBe(200);
      expect(res.headers['x-cache']).toBe('BYPASS');
      expect(res.body.productos).toHaveLength(1);
      expect(Date.now() - inicio).toBeLessThan(1_000); // no se queda esperando a Redis
    });

    it('las escrituras funcionan igual (no fallan por no poder invalidar)', async () => {
      const comercio = nuevoComercio();

      const res = await crearProducto(appSinRedis, comercio);

      expect(res.status).toBe(201);
      expect(await db.producto.count({ where: { comercioId: comercio } })).toBe(1);
    });
  });
});
