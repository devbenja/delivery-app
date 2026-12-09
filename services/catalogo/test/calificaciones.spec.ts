// El promedio de estrellas de cada comercio (contracts/events/catalogo.asyncapi.yaml v0.5.0 y
// contracts/api/catalogo.openapi.yaml v0.5.0, docs/adr/016-calificaciones-y-propinas.md): un dato precalculado
// que catálogo actualiza con cada pedido.calificado.v1, sin contar dos veces un evento repetido.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, contratoApi, esperarQue } from '@delivery/shared';
import { dormir, nuevoComercio, startApp } from './support/helpers';

const api = contratoApi('catalogo.openapi.yaml');

type Promedio = { comercio_id: string; promedio: number; cantidad: number };

describe('Promedio de las calificaciones de cada comercio (v0.5.0)', () => {
  let app: INestApplication;
  let bus: BusDePrueba;

  beforeAll(async () => {
    app = await startApp();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
  });

  afterAll(async () => {
    await bus?.cerrar();
    await app?.close();
  });

  const calificado = (comercioId: string, estrellas: number, pedidoId = randomUUID()) => ({
    pedido_id: pedidoId,
    comercio_id: comercioId,
    repartidor_id: randomUUID(),
    estrellas_comercio: estrellas,
    estrellas_repartidor: 5,
    calificado_en: new Date().toISOString(),
  });

  const lista = async () => {
    const res = await request(app.getHttpServer()).get('/comercios/calificaciones').expect(200);
    expect(api.validar('ListaCalificaciones', res.body)).toEqual({ ok: true });
    return res.body.comercios as Promedio[];
  };
  const promedioDe = async (comercioId: string) => (await lista()).find((c) => c.comercio_id === comercioId);
  const esperarCantidad = (comercioId: string, cantidad: number) =>
    esperarQue(async () => (await promedioDe(comercioId))?.cantidad === cantidad, 8_000, `${cantidad} calificaciones del comercio`);

  it('es público y suma cada calificación: 5, 4 y 4 → 4.3 de 3', async () => {
    const comercio = nuevoComercio();
    for (const e of [5, 4, 4]) await bus.publicar('pedido.calificado.v1', calificado(comercio, e));

    await esperarCantidad(comercio, 3);
    expect(await promedioDe(comercio)).toEqual({ comercio_id: comercio, promedio: 4.3, cantidad: 3 });
  });

  it('redondea a 1 decimal: 5, 5 y 4 → 4.7', async () => {
    const comercio = nuevoComercio();
    for (const e of [5, 5, 4]) await bus.publicar('pedido.calificado.v1', calificado(comercio, e));
    await esperarCantidad(comercio, 3);
    expect((await promedioDe(comercio))?.promedio).toBe(4.7);
  });

  it('un comercio sin calificaciones no aparece', async () => {
    expect(await promedioDe(nuevoComercio())).toBeUndefined();
  });

  it('el mismo pedido calificado dos veces (evento repetido, otro event_id) cuenta una sola vez', async () => {
    const comercio = nuevoComercio();
    const pedido = randomUUID();
    await bus.publicar('pedido.calificado.v1', calificado(comercio, 2, pedido));
    await bus.publicar('pedido.calificado.v1', calificado(comercio, 2, pedido));
    await bus.publicar('pedido.calificado.v1', calificado(comercio, 4));

    await esperarCantidad(comercio, 2);
    await dormir(400);
    expect(await promedioDe(comercio)).toEqual({ comercio_id: comercio, promedio: 3, cantidad: 2 });
  });

  it('muchas calificaciones a la vez del mismo comercio: no se pierde ninguna', async () => {
    const comercio = nuevoComercio();
    await Promise.all(Array.from({ length: 20 }, (_, i) => bus.publicar('pedido.calificado.v1', calificado(comercio, (i % 5) + 1))));

    await esperarCantidad(comercio, 20);
    expect((await promedioDe(comercio))?.promedio).toBe(3);
  });

  it('un evento fuera de contrato (6 estrellas) va a la DLQ y no cambia el promedio', async () => {
    const comercio = nuevoComercio();
    await bus.publicar('pedido.calificado.v1', calificado(comercio, 5));
    await esperarCantidad(comercio, 1);
    const antes = await bus.mensajesEn('catalogo.pedidos.dlq');

    await bus.publicar('pedido.calificado.v1', calificado(comercio, 6));

    await esperarQue(async () => (await bus.mensajesEn('catalogo.pedidos.dlq')) === antes + 1, 8_000, 'el mensaje en la DLQ');
    expect(await promedioDe(comercio)).toEqual({ comercio_id: comercio, promedio: 5, cantidad: 1 });
  });
});
