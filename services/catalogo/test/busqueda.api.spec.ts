// Tests de integración de la búsqueda (Fase 17) contra contracts/api/catalogo.openapi.yaml v0.3.0:
// GET /productos/buscar, tolerante a tildes, mayúsculas y errores de tipeo, ordenada por relevancia.
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { crearProducto, nuevoComercio, productoValido, startApp, testDb } from './support/helpers';

describe('Búsqueda de productos en toda la plataforma', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('catalogo.openapi.yaml');

  // Dos fritangas y una pizzería de Managua.
  const fritanga = nuevoComercio();
  const otraFritanga = nuevoComercio();
  const pizzeria = nuevoComercio();

  const crear = async (comercio: string, nombre: string, extra: Record<string, unknown> = {}) => {
    // Sin descripción, salvo que el caso la traiga: así solo coincide lo que el test quiere.
    const { descripcion: _sinDescripcion, ...base } = productoValido({ nombre, moneda: 'NIO' });
    const res = await crearProducto(app, comercio, { ...base, ...extra });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  let ids: Record<string, string>;

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
    // La búsqueda mira TODOS los comercios: se empieza con la base vacía para que los otros archivos no se cuelen.
    await db.producto.deleteMany();

    ids = {
      vigoron: await crear(fritanga, 'Vigorón', { descripcion: 'Yuca, chicharrón y ensalada de repollo' }),
      nacatamal: await crear(fritanga, 'Nacatamal'),
      nacatamalPollo: await crear(otraFritanga, 'Nacatamal de pollo con arroz', { stock: 0 }),
      quesillo: await crear(otraFritanga, 'Quesillo', { descripcion: 'Tortilla con queso, cebolla y crema' }),
      cerdo: await crear(otraFritanga, 'Cerdo asado'),
      pizza: await crear(pizzeria, 'Pizza de cerdo', { descripcion: 'Con cebolla morada' }),
    };
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const buscar = (query: Record<string, string>) => request(app.getHttpServer()).get('/productos/buscar').query(query);
  const nombres = (res: request.Response) => (res.body.productos as { nombre: string }[]).map((p) => p.nombre);

  const esperarProblema = (res: request.Response) => {
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('tolerancia', () => {
    it('es pública y cumple el contrato', async () => {
      const res = await buscar({ q: 'nacatamal' });

      expect(res.status).toBe(200);
      expect(contrato.validar('ResultadoBusqueda', res.body)).toEqual({ ok: true });
      expect(res.body.q).toBe('nacatamal');
    });

    it('sin tildes ni mayúsculas: "vigoron" y "VIGORÓN" encuentran "Vigorón"', async () => {
      for (const q of ['vigoron', 'VIGORÓN', 'Vigorón']) {
        const res = await buscar({ q });
        expect(nombres(res)[0]).toBe('Vigorón');
        expect(res.body.productos[0].relevancia).toBe(1);
      }
    });

    it('con errores de tipeo: "nacatmal" y "bigoron" igual encuentran', async () => {
      expect(nombres(await buscar({ q: 'nacatmal' }))).toContain('Nacatamal');
      expect(nombres(await buscar({ q: 'bigoron' }))).toContain('Vigorón');
    });

    it('por una parte de la palabra: "catam" encuentra los nacatamales', async () => {
      const encontrados = nombres(await buscar({ q: 'catam' }));

      expect(encontrados).toEqual(expect.arrayContaining(['Nacatamal', 'Nacatamal de pollo con arroz']));
    });

    it('también busca en la descripción (sin tilde: "chicharron")', async () => {
      const res = await buscar({ q: 'chicharron' });

      expect(nombres(res)).toEqual(['Vigorón']);
      expect(res.body.productos[0].relevancia).toBeLessThanOrEqual(0.6);
    });

    it('lo que no se parece no aparece; sin coincidencias, lista vacía', async () => {
      expect(nombres(await buscar({ q: 'nacatamal' }))).not.toContain('Pizza de cerdo');
      const nada = await buscar({ q: 'sushi' });
      expect(nada.status).toBe(200);
      expect(nada.body.productos).toEqual([]);
    });
  });

  describe('resultados', () => {
    it('trae los de todos los comercios, incluidos los sin stock', async () => {
      const res = await buscar({ q: 'nacatamal' });
      const encontrados = res.body.productos as { id: string; comercio_id: string; disponible: boolean }[];

      expect(encontrados.map((p) => p.id)).toEqual([ids.nacatamal, ids.nacatamalPollo]);
      expect(encontrados.map((p) => p.comercio_id)).toEqual([fritanga, otraFritanga]);
      expect(encontrados[1].disponible).toBe(false);
    });

    it('a igual relevancia, primero el nombre más parecido a lo buscado entero', async () => {
      const res = await buscar({ q: 'nacatamal' });

      expect(res.body.productos.map((p: { relevancia: number }) => p.relevancia)).toEqual([1, 1]);
      expect(nombres(res)).toEqual(['Nacatamal', 'Nacatamal de pollo con arroz']);
    });

    it('el nombre pesa más que la descripción', async () => {
      // "cebolla" está en la descripción de dos productos; "cerdo", en el nombre de dos.
      const cerdo = nombres(await buscar({ q: 'cerdo' }));
      expect(cerdo.slice(0, 2).sort()).toEqual(['Cerdo asado', 'Pizza de cerdo']);

      const res = await buscar({ q: 'cebolla' });
      expect(nombres(res).sort()).toEqual(['Pizza de cerdo', 'Quesillo']);
      for (const p of res.body.productos) expect(p.relevancia).toBeLessThanOrEqual(0.6);
    });

    it('ordenados por relevancia, de mayor a menor', async () => {
      const relevancias = (await buscar({ q: 'nacatmal' })).body.productos.map((p: { relevancia: number }) => p.relevancia);

      expect(relevancias.length).toBeGreaterThan(0);
      expect([...relevancias].sort((a, b) => b - a)).toEqual(relevancias);
    });

    it('respeta el límite (por defecto 20)', async () => {
      const muchos = nuevoComercio();
      for (let i = 1; i <= 22; i++) await crear(muchos, `Taco ${i}`);

      expect((await buscar({ q: 'taco' })).body.productos).toHaveLength(20);
      expect((await buscar({ q: 'taco', limite: '3' })).body.productos).toHaveLength(3);
      await db.producto.deleteMany({ where: { comercioId: muchos } });
    });

    it('ignora los espacios de los extremos y los devuelve recortado', async () => {
      const res = await buscar({ q: '  quesillo  ' });

      expect(res.body.q).toBe('quesillo');
      expect(nombres(res)).toEqual(['Quesillo']);
    });

    it('los comodines de SQL se buscan como texto: "%%" y "__" no encuentran todo', async () => {
      expect((await buscar({ q: '%%' })).body.productos).toEqual([]);
      expect((await buscar({ q: '__' })).body.productos).toEqual([]);
    });

    it('un texto con comillas no rompe la consulta (va como parámetro)', async () => {
      const res = await buscar({ q: "'; DROP TABLE productos; --" });

      expect(res.status).toBe(200);
      expect(await db.producto.count()).toBeGreaterThan(0);
    });
  });

  describe('validación (400)', () => {
    it.each([
      ['sin q', {}],
      ['q de 1 letra', { q: 'a' }],
      ['q de 1 letra con espacios', { q: '  a  ' }],
      ['q de más de 80', { q: 'x'.repeat(81) }],
      ['limite 0', { q: 'taco', limite: '0' }],
      ['limite 51', { q: 'taco', limite: '51' }],
      ['limite no numérico', { q: 'taco', limite: 'diez' }],
      ['limite decimal', { q: 'taco', limite: '2.5' }],
    ])('%s', async (_caso, query) => {
      esperarProblema(await buscar(query as Record<string, string>));
    });
  });

  describe('el índice del final del libro', () => {
    it('hay índices de trigramas (GIN) sobre el nombre y la descripción normalizados', async () => {
      const indices = await db.$queryRaw<{ indexname: string; indexdef: string }[]>`
        SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'productos' AND indexdef LIKE '%gin%'`;

      expect(indices.map((i) => i.indexname).sort()).toEqual(['productos_descripcion_trgm', 'productos_nombre_trgm']);
      for (const i of indices) expect(i.indexdef).toMatch(/normalizar/);
    });

    it('la búsqueda usa el índice en vez de leer la tabla entera', async () => {
      // Con pocas filas Postgres prefiere leer todo; se le prohíbe el recorrido secuencial para ver si PUEDE usarlo.
      const plan = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
        return tx.$queryRaw<{ 'QUERY PLAN': string }[]>`
          EXPLAIN SELECT id FROM productos WHERE normalizar(nombre) LIKE '%catam%'`;
      });

      expect(plan.map((f) => f['QUERY PLAN']).join('\n')).toMatch(/productos_nombre_trgm/);
    });
  });
});
