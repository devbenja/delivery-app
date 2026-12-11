// Chequeos de salud y configuración de producción (contracts/api/salud.openapi.yaml, docs/adr/019-despliegue.md).
// El gateway solo revisa Redis: si un servicio de atrás cae, esa ruta responde 502, pero el gateway sigue en pie.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { buildApp } from '../src/app.factory';
import { AppConfig, loadConfig } from '../src/config';
import { generarClaves } from './support/tokens';

const api = contratoApi('salud.openapi.yaml');
const claves = generarClaves();

function configuracion(redisUrl: string): AppConfig {
  // Los servicios de atrás apuntan a un puerto cerrado a propósito: el chequeo no debe preguntarles.
  const cerrado = 'http://127.0.0.1:9';
  return {
    port: 0,
    usuariosUrl: cerrado,
    pedidosUrl: cerrado,
    catalogoUrl: cerrado,
    notificacionesUrl: cerrado,
    despachoUrl: cerrado,
    pagosUrl: cerrado,
    operacionesUrl: cerrado,
    redisUrl,
    wsAutenticacionMs: 5_000,
    corsOrigenes: [],
    jwtPublicKeyPem: claves.publicKey,
    upstreamTimeoutMs: 500,
    limiteAuth: { maximo: 1000, ventanaMs: 60_000 },
  };
}

describe('gateway: GET /salud', () => {
  let redis: StartedRedisContainer;
  let app: INestApplication;

  beforeAll(async () => {
    redis = await new RedisContainer('redis:7-alpine').start();
    app = await buildApp(configuracion(redis.getConnectionUrl()));
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await redis?.stop();
  });

  it('/salud/vivo responde sin token', async () => {
    const res = await request(app.getHttpServer()).get('/salud/vivo').expect(200);
    expect(res.body).toEqual({ estado: 'OK', servicio: 'gateway' });
    expect(api.validar('EstadoVivo', res.body)).toEqual({ ok: true });
  });

  it('/salud/listo revisa solo Redis (no a los servicios de atrás) y responde 200', async () => {
    const res = await request(app.getHttpServer()).get('/salud/listo').expect(200);
    expect(res.body.estado).toBe('OK');
    expect(Object.keys(res.body.dependencias)).toEqual(['redis']);
    expect(api.validar('EstadoListo', res.body)).toEqual({ ok: true });
  });

  it('/salud/listo responde 503 si Redis no contesta, y /salud/vivo sigue en 200', async () => {
    const sinRedis = await buildApp(configuracion('redis://127.0.0.1:9'));
    await sinRedis.init();
    try {
      const res = await request(sinRedis.getHttpServer()).get('/salud/listo').expect(503);
      expect(res.body).toMatchObject({ estado: 'FALLA', dependencias: { redis: { estado: 'FALLA' } } });
      expect(api.validar('EstadoListo', res.body)).toEqual({ ok: true });
      await request(sinRedis.getHttpServer()).get('/salud/vivo').expect(200);
    } finally {
      await sinRedis.close();
    }
  });
});

describe('gateway: configuración en producción', () => {
  it('sin CORS_ORIGENES no abre CORS a nadie (los paneles van por el mismo origen)', () => {
    const archivoClave = path.join(mkdtempSync(path.join(tmpdir(), 'gateway-')), 'jwt-public.pem');
    writeFileSync(archivoClave, claves.publicKey);
    const config = loadConfig({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      JWT_PUBLIC_KEY_FILE: archivoClave,
      USUARIOS_URL: 'http://usuarios:3002',
      PEDIDOS_URL: 'http://pedidos:3001',
      CATALOGO_URL: 'http://catalogo:3003',
      NOTIFICACIONES_URL: 'http://notificaciones:3004',
      DESPACHO_URL: 'http://despacho:3005',
      PAGOS_URL: 'http://pagos:3006',
      OPERACIONES_URL: 'http://operaciones:3007',
    });
    expect(config.corsOrigenes).toEqual([]);
  });

  it('se niega a arrancar sin sus variables y las nombra todas', () => {
    let mensaje = '';
    try {
      loadConfig({ NODE_ENV: 'production' });
    } catch (e) {
      mensaje = (e as Error).message;
    }
    for (const variable of [
      'REDIS_URL',
      'JWT_PUBLIC_KEY_FILE',
      'USUARIOS_URL',
      'PEDIDOS_URL',
      'CATALOGO_URL',
      'NOTIFICACIONES_URL',
      'DESPACHO_URL',
      'PAGOS_URL',
      'OPERACIONES_URL',
    ]) {
      expect(mensaje).toContain(variable);
    }
  });
});
