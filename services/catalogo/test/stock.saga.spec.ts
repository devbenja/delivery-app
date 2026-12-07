// Paso 2 de la saga (contracts/events/catalogo.asyncapi.yaml): reservar el stock al llegar
// `pedido.creado.v1` y devolverlo (compensación) al llegar `pedido.cancelado.v1`.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, capturarSpans, contratoEventos, esperarQue } from '@delivery/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import { crearProducto, dormir, guardarHorario, nuevoComercio, productoValido, SIEMPRE_ABIERTO, SIEMPRE_CERRADO, startApp, testDb, todaLaSemana } from './support/helpers';

const contrato = contratoEventos('catalogo.asyncapi.yaml');

describe('Saga del pedido: reservar y devolver stock', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let bus: BusDePrueba;
  let spans: ReturnType<typeof capturarSpans>;

  beforeAll(async () => {
    app = await startApp(); // startApp ya inició la telemetría del servicio
    spans = capturarSpans();
    db = testDb();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    await bus.escuchar('stock.reservado.v1', 'stock.rechazado.v1');
  });

  afterAll(async () => {
    await bus?.cerrar();
    await app?.close();
    await db?.$disconnect();
  });

  /** Un comercio con dos productos: vigorón (stock 5) y tiste (stock 3). Abierto siempre, salvo que se diga otra cosa. */
  async function comercioConMenu(semana: object | null = SIEMPRE_ABIERTO) {
    const comercioId = nuevoComercio();
    if (semana) await guardarHorario(app, comercioId, semana).expect(200);
    const vigoron = (await crearProducto(app, comercioId, productoValido({ nombre: 'Vigorón', precio_centavos: 12000, moneda: 'NIO', stock: 5 })).expect(201)).body;
    const tiste = (await crearProducto(app, comercioId, productoValido({ nombre: 'Tiste', precio_centavos: 4000, moneda: 'NIO', stock: 3 })).expect(201)).body;
    return { comercioId, vigoron, tiste };
  }

  function pedidoCreado(
    comercioId: string,
    items: { producto: { id: string; nombre: string; precio_centavos: number }; cantidad: number; precio?: number }[],
    moneda = 'NIO',
    creadoEn = new Date().toISOString(),
  ) {
    const lineas = items.map(({ producto, cantidad, precio }) => ({
      producto_id: producto.id,
      nombre: producto.nombre,
      cantidad,
      precio_unitario_centavos: precio ?? producto.precio_centavos,
    }));
    return {
      pedido_id: randomUUID(),
      cliente_id: randomUUID(),
      comercio_id: comercioId,
      items: lineas,
      total_centavos: lineas.reduce((s, l) => s + l.cantidad * l.precio_unitario_centavos, 0),
      moneda,
      direccion_entrega: { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.256 },
      creado_en: creadoEn,
    };
  }

  const cancelado = (p: { pedido_id: string; cliente_id: string; comercio_id: string }, motivo = 'CANCELADO_POR_CLIENTE') => ({
    pedido_id: p.pedido_id,
    cliente_id: p.cliente_id,
    comercio_id: p.comercio_id,
    motivo,
    cancelado_en: new Date().toISOString(),
  });

  const stockDe = async (id: string) => (await db.producto.findUniqueOrThrow({ where: { id } })).stock;
  const respuestaDe = (pedidoId: string) => bus.esperar((e) => e.payload.pedido_id === pedidoId);

  it('reserva el stock de todos los ítems y responde stock.reservado.v1 (cumple el contrato, mismo trace_id)', async () => {
    const { comercioId, vigoron, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [
      { producto: vigoron, cantidad: 2 },
      { producto: tiste, cantidad: 3 },
    ]);

    const enviado = await bus.publicar('pedido.creado.v1', pedido);
    const respuesta = await respuestaDe(pedido.pedido_id);

    expect(respuesta.event_type).toBe('stock.reservado.v1');
    expect(contrato.validar('StockReservadoEvento', respuesta)).toEqual({ ok: true });
    expect(respuesta.trace_id).toBe(enviado.trace_id);
    expect(respuesta.payload).toEqual({ pedido_id: pedido.pedido_id, comercio_id: comercioId });
    expect(await stockDe(vigoron.id)).toBe(3);
    expect(await stockDe(tiste.id)).toBe(0);
  });

  it('el recorrido sigue: stock.reservado.v1 sale con un traceparent hijo del que trajo pedido.creado.v1 (docs/adr/005)', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 1 }]);
    const traceId = 'feedbeef00000000feedbeef00000000';
    const entrante = `00-${traceId}-2222222222222222-01`;

    await bus.publicar('pedido.creado.v1', pedido, { trace_id: traceId }, { traceparent: entrante });
    const respuesta = await respuestaDe(pedido.pedido_id);

    expect(respuesta.trace_id).toBe(traceId);
    const saliente = String(bus.headersDe(respuesta).traceparent);
    expect(saliente).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
    expect(saliente).not.toBe(entrante);

    // El árbol: el mensaje que llegó → consumir (span de catálogo) → publicar (cuelga de consumir gracias
    // al traceparent que guardó la outbox) → el header que sale es el de "publicar".
    const delRecorrido = () => spans.spans().filter((s) => s.trace_id === traceId);
    await esperarQue(() => delRecorrido().some((s) => s.nombre === 'publicar stock.reservado.v1'), 5_000, 'el span de publicar');
    const consumir = delRecorrido().find((s) => s.nombre === 'consumir pedido.creado.v1')!;
    const publicar = delRecorrido().find((s) => s.nombre === 'publicar stock.reservado.v1')!;
    expect(consumir.padre).toBe('2222222222222222');
    expect(publicar.padre).toBe(consumir.span_id);
    expect(saliente).toBe(`00-${traceId}-${publicar.span_id}-01`);
  });

  it('un mensaje sin traceparent (viejo) sigue el recorrido con el trace_id de su sobre', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 1 }]);

    const enviado = await bus.publicar('pedido.creado.v1', pedido);
    const respuesta = await respuestaDe(pedido.pedido_id);

    expect(String(bus.headersDe(respuesta).traceparent).split('-')[1]).toBe(enviado.trace_id);
  });

  it('el menú muestra el stock nuevo enseguida (se borra la copia de Redis)', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    await request(app.getHttpServer()).get(`/comercios/${comercioId}/productos`).expect(200); // llena la caché
    const pedido = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 3 }]);

    await bus.publicar('pedido.creado.v1', pedido);
    await respuestaDe(pedido.pedido_id);

    const menu = await request(app.getHttpServer()).get(`/comercios/${comercioId}/productos`).expect(200);
    expect(menu.body.productos.find((p: { id: string }) => p.id === tiste.id)).toMatchObject({ stock: 0, disponible: false });
  });

  it('todo o nada: si un ítem no alcanza, no resta NINGUNO y responde SIN_STOCK con ese producto', async () => {
    const { comercioId, vigoron, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [
      { producto: vigoron, cantidad: 2 },
      { producto: tiste, cantidad: 4 },
    ]);

    await bus.publicar('pedido.creado.v1', pedido);
    const respuesta = await respuestaDe(pedido.pedido_id);

    expect(respuesta.event_type).toBe('stock.rechazado.v1');
    expect(contrato.validar('StockRechazadoEvento', respuesta)).toEqual({ ok: true });
    expect(respuesta.payload).toMatchObject({ motivo: 'SIN_STOCK', producto_id: tiste.id });
    expect(await stockDe(vigoron.id)).toBe(5);
    expect(await stockDe(tiste.id)).toBe(3);
  });

  it('el mismo producto en dos líneas suma las cantidades', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [
      { producto: tiste, cantidad: 2 },
      { producto: tiste, cantidad: 2 },
    ]);

    await bus.publicar('pedido.creado.v1', pedido);

    expect((await respuestaDe(pedido.pedido_id)).payload).toMatchObject({ motivo: 'SIN_STOCK', producto_id: tiste.id });
    expect(await stockDe(tiste.id)).toBe(3);
  });

  it('el precio lo decide el catálogo: un precio distinto (o otra moneda) → PRECIO_DISTINTO', async () => {
    const { comercioId, vigoron } = await comercioConMenu();
    const barato = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1, precio: 1 }]);
    const enDolares = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1 }], 'USD');

    await bus.publicar('pedido.creado.v1', barato);
    await bus.publicar('pedido.creado.v1', enDolares);

    expect((await respuestaDe(barato.pedido_id)).payload).toMatchObject({ motivo: 'PRECIO_DISTINTO', producto_id: vigoron.id });
    expect((await respuestaDe(enDolares.pedido_id)).payload).toMatchObject({ motivo: 'PRECIO_DISTINTO' });
    expect(await stockDe(vigoron.id)).toBe(5);
  });

  it('un producto de OTRO comercio (o inexistente) → PRODUCTO_NO_ENCONTRADO', async () => {
    const { vigoron } = await comercioConMenu();
    const otro = await comercioConMenu();
    const ajeno = pedidoCreado(otro.comercioId, [{ producto: vigoron, cantidad: 1 }]);
    const inexistente = pedidoCreado(otro.comercioId, [{ producto: { id: randomUUID(), nombre: 'Fantasma', precio_centavos: 100 }, cantidad: 1 }]);

    await bus.publicar('pedido.creado.v1', ajeno);
    await bus.publicar('pedido.creado.v1', inexistente);

    expect((await respuestaDe(ajeno.pedido_id)).payload).toMatchObject({ motivo: 'PRODUCTO_NO_ENCONTRADO', producto_id: vigoron.id });
    expect((await respuestaDe(inexistente.pedido_id)).payload.motivo).toBe('PRODUCTO_NO_ENCONTRADO');
    expect(await stockDe(vigoron.id)).toBe(5);
  });

  it('el mismo pedido.creado.v1 repetido (incluso al mismo tiempo) reserva UNA sola vez', async () => {
    const { comercioId, vigoron } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 2 }]);

    const sobre = await bus.publicar('pedido.creado.v1', pedido);
    await Promise.all([bus.publicar('pedido.creado.v1', pedido, sobre), bus.publicar('pedido.creado.v1', pedido, sobre)]);
    await respuestaDe(pedido.pedido_id);
    await dormir(800);

    expect(await stockDe(vigoron.id)).toBe(3);
    expect(bus.delPedido(pedido.pedido_id)).toHaveLength(1);
  });

  it('dos pedidos por la última unidad al mismo tiempo: uno reserva y el otro SIN_STOCK', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    const a = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 2 }]);
    const b = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 2 }]);

    await Promise.all([bus.publicar('pedido.creado.v1', a), bus.publicar('pedido.creado.v1', b)]);
    const tipos = [(await respuestaDe(a.pedido_id)).event_type, (await respuestaDe(b.pedido_id)).event_type].sort();

    expect(tipos).toEqual(['stock.rechazado.v1', 'stock.reservado.v1']);
    expect(await stockDe(tiste.id)).toBe(1);
  });

  it('compensación: pedido.cancelado.v1 devuelve el stock reservado, una sola vez aunque se repita', async () => {
    const { comercioId, vigoron, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [
      { producto: vigoron, cantidad: 2 },
      { producto: tiste, cantidad: 1 },
    ]);
    await bus.publicar('pedido.creado.v1', pedido);
    await respuestaDe(pedido.pedido_id);

    const sobre = await bus.publicar('pedido.cancelado.v1', cancelado(pedido));
    await bus.publicar('pedido.cancelado.v1', cancelado(pedido), sobre);

    await esperarQue(async () => (await stockDe(vigoron.id)) === 5, 5_000, 'la devolución del stock');
    await dormir(500);
    expect(await stockDe(vigoron.id)).toBe(5);
    expect(await stockDe(tiste.id)).toBe(3);
    expect((await db.reserva.findUniqueOrThrow({ where: { pedidoId: pedido.pedido_id } })).estado).toBe('LIBERADA');
  });

  it('Fase 11: si el comercio rechaza el pedido ya pagado (RECHAZADO_POR_COMERCIO), el stock vuelve al menú', async () => {
    const { comercioId, vigoron, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 3 }]);
    await bus.publicar('pedido.creado.v1', pedido);
    await respuestaDe(pedido.pedido_id);
    expect(await stockDe(vigoron.id)).toBe(2);

    await bus.publicar('pedido.cancelado.v1', cancelado(pedido, 'RECHAZADO_POR_COMERCIO'));

    await esperarQue(async () => (await stockDe(vigoron.id)) === 5, 5_000, 'la devolución del stock');
    expect(await stockDe(tiste.id)).toBe(3);
  });

  it('cancelar un pedido cuya reserva fue rechazada no suma stock de más', async () => {
    const { comercioId, tiste } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: tiste, cantidad: 9 }]);
    await bus.publicar('pedido.creado.v1', pedido);
    await respuestaDe(pedido.pedido_id);

    await bus.publicar('pedido.cancelado.v1', cancelado(pedido, 'SIN_STOCK'));
    await dormir(500);

    expect(await stockDe(tiste.id)).toBe(3);
  });

  it('fuera de orden: si la cancelación llega ANTES que el pedido, deja una lápida y nunca resta stock', async () => {
    const { comercioId, vigoron } = await comercioConMenu();
    const pedido = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 2 }]);

    await bus.publicar('pedido.cancelado.v1', cancelado(pedido, 'PAGO_VENCIDO'));
    await esperarQue(async () => (await db.reserva.findUnique({ where: { pedidoId: pedido.pedido_id } }))?.estado === 'CANCELADA', 5_000, 'la lápida');
    await bus.publicar('pedido.creado.v1', pedido);
    await dormir(800);

    expect(await stockDe(vigoron.id)).toBe(5);
    expect(bus.delPedido(pedido.pedido_id)).toHaveLength(0);
  });

  describe('v0.3.0: los comercios cerrados no reciben pedidos', () => {
    /** Responde rechazado por COMERCIO_CERRADO, sin decir producto, y sin tocar el stock. */
    async function rechazadoPorCerrado(comercioId: string, pedido: ReturnType<typeof pedidoCreado>, productoId: string) {
      await bus.publicar('pedido.creado.v1', pedido);
      const respuesta = await respuestaDe(pedido.pedido_id);

      expect(respuesta.event_type).toBe('stock.rechazado.v1');
      expect(contrato.validar('StockRechazadoEvento', respuesta)).toEqual({ ok: true });
      expect(respuesta.payload).toEqual({ pedido_id: pedido.pedido_id, comercio_id: comercioId, motivo: 'COMERCIO_CERRADO', producto_id: null });
      expect(await stockDe(productoId)).toBe(5);
      expect(await db.reserva.findUnique({ where: { pedidoId: pedido.pedido_id } })).toMatchObject({ estado: 'RECHAZADA', motivo: 'COMERCIO_CERRADO' });
    }

    it('un comercio cerrado toda la semana rechaza con COMERCIO_CERRADO y no resta stock', async () => {
      const { comercioId, vigoron } = await comercioConMenu(SIEMPRE_CERRADO);
      await rechazadoPorCerrado(comercioId, pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1 }]), vigoron.id);
    });

    it('un comercio que nunca cargó su horario está cerrado', async () => {
      const { comercioId, vigoron } = await comercioConMenu(null);
      await rechazadoPorCerrado(comercioId, pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1 }]), vigoron.id);
    });

    it('decide con la hora del pedido (creado_en) en Managua, no con la hora en que llega el evento', async () => {
      // De 08:00 a 22:00 todos los días, hora de Managua (UTC−6).
      const { comercioId, vigoron } = await comercioConMenu(todaLaSemana([{ abre: '08:00', cierra: '22:00' }]));

      // Lunes 7 de diciembre de 2026, 03:00 en Managua = 09:00 UTC: cerrado.
      const deMadrugada = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1 }], 'NIO', '2026-12-07T09:00:00.000Z');
      await rechazadoPorCerrado(comercioId, deMadrugada, vigoron.id);

      // El mismo lunes a las 12:00 en Managua = 18:00 UTC: abierto.
      const alMediodia = pedidoCreado(comercioId, [{ producto: vigoron, cantidad: 1 }], 'NIO', '2026-12-07T18:00:00.000Z');
      await bus.publicar('pedido.creado.v1', alMediodia);
      expect((await respuestaDe(alMediodia.pedido_id)).event_type).toBe('stock.reservado.v1');
      expect(await stockDe(vigoron.id)).toBe(4);
    });
  });
});
