// Tests de integración de la API de productos contra contracts/api/catalogo.openapi.yaml
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { bearer, crearProducto, nuevoComercio, productoValido, startApp, testDb } from './support/helpers';

describe('API de productos', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('catalogo.openapi.yaml');

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const esperarProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('POST /productos', () => {
    it('un comercio crea un producto a su nombre: 201, contrato y Location', async () => {
      const comercio = nuevoComercio();

      const res = await crearProducto(app, comercio);

      expect(res.status).toBe(201);
      expect(contrato.validar('Producto', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ ...productoValido(), comercio_id: comercio, disponible: true });
      expect(res.headers.location).toBe(`/productos/${res.body.id}`);
    });

    it('con stock 0 el producto queda no disponible', async () => {
      const res = await crearProducto(app, nuevoComercio(), productoValido({ stock: 0 }));

      expect(res.status).toBe(201);
      expect(res.body.disponible).toBe(false);
    });

    it('la descripción es opcional: sin ella queda en null', async () => {
      const { descripcion: _omitida, ...sinDescripcion } = productoValido();

      const res = await crearProducto(app, nuevoComercio(), sinDescripcion);

      expect(res.status).toBe(201);
      expect(res.body.descripcion).toBeNull();
    });

    it('el comercio_id no se acepta en el cuerpo: el dueño sale del token', async () => {
      const comercio = nuevoComercio();

      const res = await crearProducto(app, comercio, { ...productoValido(), comercio_id: randomUUID() });

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'comercio_id' })]));
      expect(await db.producto.count({ where: { comercioId: comercio } })).toBe(0);
    });

    it.each([
      ['precio_centavos', { precio_centavos: 0 }],
      ['stock', { stock: -1 }],
      ['nombre', { nombre: '' }],
      ['moneda', { moneda: 'pesos' }],
    ])('rechaza %s inválido con 400 y el detalle del campo', async (campo, cambio) => {
      const res = await crearProducto(app, nuevoComercio(), productoValido(cambio));

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo })]));
    });

    it('sin token responde 401 con WWW-Authenticate', async () => {
      const res = await http().post('/productos').send(productoValido());

      esperarProblema(res, 401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'] as const)('el rol %s no puede crear productos: 403', async (rol) => {
      const sub = randomUUID();

      const res = await http().post('/productos').set('Authorization', bearer(sub, rol)).send(productoValido());

      esperarProblema(res, 403);
      expect(await db.producto.count({ where: { comercioId: sub } })).toBe(0);
    });
  });

  describe('PATCH /productos/:productoId', () => {
    it('el dueño cambia solo los campos enviados', async () => {
      const comercio = nuevoComercio();
      const creado = (await crearProducto(app, comercio)).body;

      const res = await http()
        .patch(`/productos/${creado.id}`)
        .set('Authorization', bearer(comercio))
        .send({ precio_centavos: 1500, stock: 0 });

      expect(res.status).toBe(200);
      expect(contrato.validar('Producto', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ nombre: creado.nombre, descripcion: creado.descripcion, precio_centavos: 1500, stock: 0, disponible: false });
    });

    it('descripcion = null borra la descripción', async () => {
      const comercio = nuevoComercio();
      const creado = (await crearProducto(app, comercio)).body;

      const res = await http().patch(`/productos/${creado.id}`).set('Authorization', bearer(comercio)).send({ descripcion: null });

      expect(res.status).toBe(200);
      expect(res.body.descripcion).toBeNull();
    });

    it('un cuerpo vacío no cambia nada: 400', async () => {
      const comercio = nuevoComercio();
      const creado = (await crearProducto(app, comercio)).body;

      esperarProblema(await http().patch(`/productos/${creado.id}`).set('Authorization', bearer(comercio)).send({}), 400);
    });

    it('el producto de otro comercio responde 404 y no se modifica', async () => {
      const creado = (await crearProducto(app, nuevoComercio())).body;

      const res = await http().patch(`/productos/${creado.id}`).set('Authorization', bearer(nuevoComercio())).send({ precio_centavos: 1 });

      esperarProblema(res, 404);
      expect((await db.producto.findUnique({ where: { id: creado.id } }))?.precioCentavos).toBe(1250);
    });

    it('un CLIENTE no puede modificar productos: 403', async () => {
      const creado = (await crearProducto(app, nuevoComercio())).body;

      esperarProblema(await http().patch(`/productos/${creado.id}`).set('Authorization', bearer(randomUUID(), 'CLIENTE')).send({ stock: 1 }), 403);
    });

    it('un id que no es UUID responde 400', async () => {
      const res = await http().patch('/productos/no-es-un-uuid').set('Authorization', bearer(nuevoComercio())).send({ stock: 1 });

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual([expect.objectContaining({ campo: 'productoId' })]);
    });
  });

  describe('DELETE /productos/:productoId', () => {
    it('el dueño elimina su producto: 204, y una segunda vez ya es 404', async () => {
      const comercio = nuevoComercio();
      const creado = (await crearProducto(app, comercio)).body;

      const res = await http().delete(`/productos/${creado.id}`).set('Authorization', bearer(comercio));

      expect(res.status).toBe(204);
      expect(await db.producto.findUnique({ where: { id: creado.id } })).toBeNull();
      esperarProblema(await http().delete(`/productos/${creado.id}`).set('Authorization', bearer(comercio)), 404);
    });

    it('el producto de otro comercio responde 404 y no se elimina', async () => {
      const creado = (await crearProducto(app, nuevoComercio())).body;

      esperarProblema(await http().delete(`/productos/${creado.id}`).set('Authorization', bearer(nuevoComercio())), 404);
      expect(await db.producto.findUnique({ where: { id: creado.id } })).not.toBeNull();
    });

    it('sin token responde 401', async () => {
      esperarProblema(await http().delete(`/productos/${randomUUID()}`), 401);
    });
  });

  describe('GET /comercios/:comercioId/productos (menú)', () => {
    it('es público y trae solo los productos de ese comercio, ordenados por nombre', async () => {
      const comercio = nuevoComercio();
      await crearProducto(app, comercio, productoValido({ nombre: 'Pizza napolitana' }));
      await crearProducto(app, comercio, productoValido({ nombre: 'Empanada de carne', stock: 0 }));
      await crearProducto(app, nuevoComercio(), productoValido({ nombre: 'De otro comercio' }));

      const res = await http().get(`/comercios/${comercio}/productos`);

      expect(res.status).toBe(200);
      expect(contrato.validar('Menu', res.body)).toEqual({ ok: true });
      expect(res.body.comercio_id).toBe(comercio);
      expect(res.body.productos.map((p: { nombre: string }) => p.nombre)).toEqual(['Empanada de carne', 'Pizza napolitana']);
      expect(res.body.productos[0].disponible).toBe(false);
    });

    it('un comercio sin productos devuelve la lista vacía', async () => {
      const res = await http().get(`/comercios/${nuevoComercio()}/productos`);

      expect(res.status).toBe(200);
      expect(res.body.productos).toEqual([]);
    });

    it('un id que no es UUID responde 400', async () => {
      const res = await http().get('/comercios/no-es-un-uuid/productos');

      esperarProblema(res, 400);
      expect(res.body.errores).toEqual([expect.objectContaining({ campo: 'comercioId' })]);
    });
  });
});
