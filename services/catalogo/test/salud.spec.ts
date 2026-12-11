// Chequeos de salud y configuración de producción (contracts/api/salud.openapi.yaml, docs/adr/019-despliegue.md).
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contratoApi } from '@delivery/shared';
import { loadConfig } from '../src/config';
import { startApp } from './support/helpers';

const api = contratoApi('salud.openapi.yaml');

describe('catalogo: GET /salud', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('/salud/vivo responde sin token y sin tocar dependencias', async () => {
    const res = await request(app.getHttpServer()).get('/salud/vivo').expect(200);
    expect(res.body).toEqual({ estado: 'OK', servicio: 'catalogo' });
    expect(api.validar('EstadoVivo', res.body)).toEqual({ ok: true });
  });

  it('/salud/listo revisa postgres, redis, rabbitmq y responde 200 si todas contestan', async () => {
    const res = await request(app.getHttpServer()).get('/salud/listo').expect(200);
    expect(res.body.estado).toBe('OK');
    expect(Object.keys(res.body.dependencias).sort()).toEqual(["postgres","rabbitmq","redis"]);
    expect(api.validar('EstadoListo', res.body)).toEqual({ ok: true });
  });
});

describe('catalogo: configuración en producción', () => {
  it('se niega a arrancar sin sus variables y las nombra todas', () => {
    let mensaje = '';
    try {
      loadConfig({ NODE_ENV: 'production' });
    } catch (e) {
      mensaje = (e as Error).message;
    }
    for (const variable of ["DATABASE_URL","RABBITMQ_URL","REDIS_URL","JWT_PUBLIC_KEY_FILE","S3_ENDPOINT","S3_ENDPOINT_PUBLICO","S3_ACCESS_KEY","S3_SECRET_KEY"]) expect(mensaje).toContain(variable);
  });
});
