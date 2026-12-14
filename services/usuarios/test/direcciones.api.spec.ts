// La libreta de direcciones del cliente (contracts/api/usuarios.openapi.yaml v0.5.0, docs/adr/020-direcciones-del-cliente.md).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { generarClaves, registroValido, startApp, testDb } from './support/helpers';

const CASA = { nombre: 'Casa', calle: 'Altamira, Managua', referencia: 'Del semáforo, 2 c. al lago', lat: 12.1205, lng: -86.256 };
const RUTA = '/usuarios/me/direcciones';

describe('Direcciones del cliente', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('usuarios.openapi.yaml');

  beforeAll(async () => {
    app = await startApp({ jwtPrivateKeyPem: generarClaves().privateKey });
    db = testDb();
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  async function entrar(rol = 'CLIENTE') {
    const datos = registroValido({ rol });
    const { body: usuario } = await request(app.getHttpServer()).post('/auth/registro').send(datos).expect(201);
    const { body } = await request(app.getHttpServer()).post('/auth/login').send({ email: datos.email, password: datos.password }).expect(200);
    const con = (r: request.Test) => r.set('authorization', `Bearer ${body.access_token}`);
    const http = () => request(app.getHttpServer());
    return {
      id: usuario.id as string,
      listar: () => con(http().get(RUTA)),
      guardar: (d: object = CASA) => con(http().post(RUTA)).send(d),
      cambiar: (id: string, d: object) => con(http().put(`${RUTA}/${id}`)).send(d),
      borrar: (id: string) => con(http().delete(`${RUTA}/${id}`)),
      elegir: (id: string) => con(http().put(`${RUTA}/${id}/predeterminada`)),
    };
  }
  type Cliente = Awaited<ReturnType<typeof entrar>>;
  const libreta = async (c: Cliente) => {
    const { body } = await c.listar().expect(200);
    expect(contrato.validar('ListaDirecciones', body)).toEqual({ ok: true });
    return body.direcciones as { id: string; nombre: string; predeterminada: boolean }[];
  };

  it('empieza vacía; la primera dirección queda como predeterminada', async () => {
    const ana = await entrar();
    expect(await libreta(ana)).toEqual([]);

    const res = await ana.guardar().expect(201);

    expect(contrato.validar('DireccionGuardada', res.body)).toEqual({ ok: true });
    expect(res.body).toMatchObject({ ...CASA, predeterminada: true });
    expect(await libreta(ana)).toEqual([res.body]);
  });

  it('la referencia es opcional y los textos se guardan sin espacios de más', async () => {
    const ana = await entrar();
    const { body } = await ana.guardar({ nombre: '  Trabajo ', calle: ' Bolonia ', referencia: '   ', lat: 12.1, lng: -86.2 }).expect(201);
    expect(body).toMatchObject({ nombre: 'Trabajo', calle: 'Bolonia', referencia: null });
  });

  it('una nueva pasa a ser la predeterminada, y la lista la muestra primero', async () => {
    const ana = await entrar();
    await ana.guardar();
    await ana.guardar({ ...CASA, nombre: 'Trabajo' });
    expect((await libreta(ana)).map((d) => [d.nombre, d.predeterminada])).toEqual([['Trabajo', true], ['Casa', false]]);
  });

  it('elegir otra desmarca la anterior, y repetirlo no cambia nada', async () => {
    const ana = await entrar();
    const casa = (await ana.guardar()).body;
    await ana.guardar({ ...CASA, nombre: 'Trabajo' });
    await ana.elegir(casa.id).expect(204);
    await ana.elegir(casa.id).expect(204);
    expect((await libreta(ana)).map((d) => [d.nombre, d.predeterminada])).toEqual([['Casa', true], ['Trabajo', false]]);
  });

  it('corregir reemplaza los datos y no toca cuál es la predeterminada', async () => {
    const ana = await entrar();
    const casa = (await ana.guardar()).body;
    await ana.guardar({ ...CASA, nombre: 'Trabajo' });
    const { body } = await ana.cambiar(casa.id, { nombre: 'Casa nueva', calle: 'Los Robles', lat: 12.11, lng: -86.26 }).expect(200);
    expect(body).toEqual({ id: casa.id, nombre: 'Casa nueva', calle: 'Los Robles', referencia: null, lat: 12.11, lng: -86.26, predeterminada: false });
  });

  it('al borrar la predeterminada, la más nueva de las que quedan ocupa su lugar', async () => {
    const ana = await entrar();
    await ana.guardar({ ...CASA, nombre: 'Uno' });
    await ana.guardar({ ...CASA, nombre: 'Dos' });
    const tres = (await ana.guardar({ ...CASA, nombre: 'Tres' })).body;
    await ana.borrar(tres.id).expect(204);
    expect((await libreta(ana)).map((d) => [d.nombre, d.predeterminada])).toEqual([['Dos', true], ['Uno', false]]);
    await ana.borrar(tres.id).expect(404);
  });

  it('una dirección ajena, una que no existe y un id que no es UUID responden lo mismo: 404', async () => {
    const [ana, luis] = [await entrar(), await entrar()];
    const { id } = (await ana.guardar()).body;
    for (const ajeno of [id, randomUUID(), 'no-es-uuid']) {
      for (const res of [await luis.cambiar(ajeno, CASA), await luis.borrar(ajeno), await luis.elegir(ajeno)]) {
        expect(res.status).toBe(404);
        expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      }
    }
    expect(await libreta(luis)).toEqual([]);
    expect(await libreta(ana)).toHaveLength(1);
  });

  it('rechaza lo que no cumple el contrato', async () => {
    const ana = await entrar();
    const { calle: _, ...sinCalle } = CASA;
    for (const malo of [{}, sinCalle, { ...CASA, lat: 91 }, { ...CASA, nombre: '   ' }, { ...CASA, nombre: 'x'.repeat(41) }, { ...CASA, usuario_id: randomUUID() }]) {
      await ana.guardar(malo).expect(400);
    }
    expect(await libreta(ana)).toEqual([]);
  });

  it('sin token responde 401, y los demás roles 403', async () => {
    await request(app.getHttpServer()).get(RUTA).expect(401);
    const mateo = await entrar('REPARTIDOR');
    await mateo.listar().expect(403);
    await mateo.guardar().expect(403);
  });

  it('12 guardados a la vez: entran 10, y hay exactamente una predeterminada', async () => {
    const ana = await entrar();
    const estados = (await Promise.all(Array.from({ length: 12 }, (_, i) => ana.guardar({ ...CASA, nombre: `N${i}` })))).map((r) => r.status);
    expect(estados.filter((e) => e === 201)).toHaveLength(10);
    expect(estados.filter((e) => e === 409)).toHaveLength(2);
    expect((await libreta(ana)).filter((d) => d.predeterminada)).toHaveLength(1);
  });

  it('la base misma impide dos predeterminadas, aunque el código se equivoque', async () => {
    const ana = await entrar();
    await ana.guardar();
    await ana.guardar();
    await expect(db.direccion.updateMany({ where: { usuarioId: ana.id }, data: { predeterminada: true } })).rejects.toMatchObject({ code: 'P2002' });
  });
});
