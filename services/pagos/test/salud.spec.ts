// Chequeos de salud y configuración de producción (contracts/api/salud.openapi.yaml, docs/adr/019-despliegue.md).
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contratoApi } from '@delivery/shared';
import { loadConfig } from '../src/config';
import { startApp } from './support/helpers';

const api = contratoApi('salud.openapi.yaml');

describe('pagos: GET /salud', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await startApp('http://127.0.0.1:9'));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('/salud/vivo responde sin token y sin tocar dependencias', async () => {
    const res = await request(app.getHttpServer()).get('/salud/vivo').expect(200);
    expect(res.body).toEqual({ estado: 'OK', servicio: 'pagos' });
    expect(api.validar('EstadoVivo', res.body)).toEqual({ ok: true });
  });

  it('/salud/listo revisa postgres, rabbitmq y responde 200 si todas contestan', async () => {
    const res = await request(app.getHttpServer()).get('/salud/listo').expect(200);
    expect(res.body.estado).toBe('OK');
    expect(Object.keys(res.body.dependencias).sort()).toEqual(["postgres","rabbitmq"]);
    expect(api.validar('EstadoListo', res.body)).toEqual({ ok: true });
  });
});

describe('pagos: configuración en producción', () => {
  it('se niega a arrancar sin sus variables y las nombra todas', () => {
    let mensaje = '';
    try {
      loadConfig({ NODE_ENV: 'production' });
    } catch (e) {
      mensaje = (e as Error).message;
    }
    for (const variable of ["DATABASE_URL","RABBITMQ_URL","JWT_PUBLIC_KEY_FILE","PEDIDOS_URL"]) expect(mensaje).toContain(variable);
  });
});
