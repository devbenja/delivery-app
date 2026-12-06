// GET /comercios (contracts/api/usuarios.openapi.yaml v0.2.0): el directorio público que usa la app del cliente.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { generarClaves, registroValido, startApp } from './support/helpers';

describe('Directorio de comercios', () => {
  let app: INestApplication;
  const contrato = contratoApi('usuarios.openapi.yaml');

  beforeAll(async () => {
    app = await startApp({ jwtPrivateKeyPem: generarClaves().privateKey });
  });
  afterAll(() => app?.close());

  const registrar = (nombre: string, rol: string) =>
    request(app.getHttpServer())
      .post('/auth/registro')
      .send(registroValido({ email: `${randomUUID()}@example.com`, nombre, rol }))
      .expect(201);

  it('es público y lista solo comercios, con id y nombre (nunca el email), ordenados por nombre', async () => {
    const zeta = (await registrar('Zeta Fritanga', 'COMERCIO')).body;
    const alfa = (await registrar('Alfa Comidas', 'COMERCIO')).body;
    const cliente = (await registrar('Ana', 'CLIENTE')).body;
    const repartidor = (await registrar('Mateo', 'REPARTIDOR')).body;

    const res = await request(app.getHttpServer()).get('/comercios').expect(200);

    expect(contrato.validar('ListaComercios', res.body)).toEqual({ ok: true });
    const ids = res.body.comercios.map((c: { id: string }) => c.id);
    expect(ids).toEqual(expect.arrayContaining([zeta.id, alfa.id]));
    expect(ids).not.toContain(cliente.id);
    expect(ids).not.toContain(repartidor.id);
    expect(ids.indexOf(alfa.id)).toBeLessThan(ids.indexOf(zeta.id));
    expect(res.body.comercios.find((c: { id: string }) => c.id === alfa.id)).toEqual({ id: alfa.id, nombre: 'Alfa Comidas' });
  });
});
