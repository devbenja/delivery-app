// Asignación de pedidos al repartidor libre más cercano (contracts/events/despacho.asyncapi.yaml).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import Redis from 'ioredis';
import request from 'supertest';
import { contratoApi, contratoEventos } from '@delivery/shared';
import {
  A_1200_M,
  A_300_M,
  A_8_KM,
  bearer,
  buscarEnDlq,
  canalSeguimiento,
  conectarRabbit,
  esperarHasta,
  EXCHANGE,
  eventoPedidoConfirmado,
  OBELISCO,
  publicar,
  startApp,
  testRedis,
} from './support/helpers';

describe('asignación de pedidos', () => {
  let app: INestApplication;
  let redis: Redis;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };
  const contrato = contratoApi('despacho.openapi.yaml');
  const admin = bearer(randomUUID(), 'ADMIN');

  beforeAll(async () => {
    app = await startApp();
    redis = testRedis();
    rabbit = await conectarRabbit();
  });
  beforeEach(() => redis.flushdb());
  afterAll(async () => {
    await rabbit?.conexion.close();
    redis?.disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const ubicar = (repartidor: string, punto: object) =>
    http().put('/repartidores/me/ubicacion').set('Authorization', bearer(repartidor, 'REPARTIDOR')).send(punto);
  const seguimiento = (pedidoId: string, auth = admin) => http().get(`/pedidos/${pedidoId}/seguimiento`).set('Authorization', auth);
  const miAsignacion = (repartidor: string) =>
    http().get('/repartidores/me/asignacion').set('Authorization', bearer(repartidor, 'REPARTIDOR'));

  /** Espera a que despacho registre el pedido y devuelve su seguimiento cuando tenga el estado pedido. */
  const esperarEstado = (pedidoId: string, estado: string) =>
    esperarHasta(async () => {
      const res = await seguimiento(pedidoId);
      return res.status === 200 && res.body.estado === estado ? res.body : undefined;
    });

  it('asigna el pedido al repartidor libre más cercano a la dirección de entrega', async () => {
    const cerca = randomUUID();
    await ubicar(randomUUID(), A_1200_M);
    await ubicar(cerca, A_300_M);
    const evento = eventoPedidoConfirmado(OBELISCO);

    await publicar(rabbit.canal, evento);

    const s = await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');
    expect(contrato.validar('Seguimiento', s)).toEqual({ ok: true });
    expect(s.repartidor).toMatchObject({ repartidor_id: cerca, ...A_300_M });
    expect(s.entrega).toEqual({ calle: 'Av. Corrientes 1234', ...OBELISCO });
  });

  it('la asignación queda en el log JSON con el número de guía del evento (docs/adr/005)', async () => {
    const traceId = '89abcdef0123456789abcdef01234567';
    await ubicar(randomUUID(), A_300_M);
    const evento = { ...eventoPedidoConfirmado(OBELISCO), trace_id: traceId };
    const lineas: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    const espia = vi.spyOn(process.stdout, 'write').mockImplementation((texto: string | Uint8Array, ...resto: unknown[]) => {
      lineas.push(String(texto));
      return original(texto as string, ...(resto as []));
    });
    const asignado = () =>
      lineas.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).find((l) => l.mensaje?.includes(`Pedido ${evento.payload.pedido_id} asignado`));
    try {
      await publicar(rabbit.canal, evento, evento.event_id, { traceparent: `00-${traceId}-5555555555555555-01` });
      await esperarHasta(async () => asignado());
    } finally {
      espia.mockRestore();
    }

    expect(asignado()).toMatchObject({ servicio: 'despacho', nivel: 'log', trace_id: traceId });
    expect(asignado().span_id).not.toBe('5555555555555555');
  });

  it('un pedido sin pagar (pedido.creado.v1) ni siquiera se registra: solo se escucha pedido.confirmado.v1', async () => {
    const evento = { ...eventoPedidoConfirmado(OBELISCO), event_type: 'pedido.creado.v1' };

    rabbit.canal.publish(EXCHANGE, 'pedido.creado.v1', Buffer.from(JSON.stringify(evento)), { persistent: true, messageId: evento.event_id });
    await rabbit.canal.waitForConfirms();
    await new Promise((r) => setTimeout(r, 800));

    await http().get(`/pedidos/${evento.payload.pedido_id}/seguimiento`).set('Authorization', bearer(randomUUID(), 'ADMIN')).expect(404);
  });

  it('si el comercio cargó su ubicación, busca cerca del comercio (punto de retiro)', async () => {
    const comercio = randomUUID();
    const cercaDelComercio = randomUUID();
    await http().put('/comercios/me/ubicacion').set('Authorization', bearer(comercio, 'COMERCIO')).send(A_8_KM);
    await ubicar(randomUUID(), A_300_M); // cerca de la entrega, lejos del comercio
    await ubicar(cercaDelComercio, { lat: A_8_KM.lat - 0.002, lng: A_8_KM.lng });
    const evento = eventoPedidoConfirmado(OBELISCO, { comercioId: comercio });

    await publicar(rabbit.canal, evento);

    const s = await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');
    expect(s.repartidor.repartidor_id).toBe(cercaDelComercio);
    const asignacion = await miAsignacion(cercaDelComercio);
    expect(contrato.validar('MiAsignacion', asignacion.body)).toEqual({ ok: true });
    expect(asignacion.body.pedido).toMatchObject({ pedido_id: evento.payload.pedido_id, retiro: A_8_KM });
  });

  it('un repartidor ocupado no recibe otro pedido', async () => {
    const unico = randomUUID();
    await ubicar(unico, A_300_M);
    const primero = eventoPedidoConfirmado();
    const segundo = eventoPedidoConfirmado();

    await publicar(rabbit.canal, primero);
    await esperarEstado(primero.payload.pedido_id, 'ASIGNADO');
    await publicar(rabbit.canal, segundo);

    const s = await esperarEstado(segundo.payload.pedido_id, 'BUSCANDO_REPARTIDOR');
    expect(s).toMatchObject({ repartidor: null, eta: null });
    const cerca = await http().get(`/repartidores/cercanos?lat=${OBELISCO.lat}&lng=${OBELISCO.lng}`).set('Authorization', admin);
    expect(cerca.body.repartidores).toEqual([expect.objectContaining({ repartidor_id: unico, ocupado: true })]);
  });

  it('dos pedidos al mismo tiempo nunca se quedan con el mismo repartidor', async () => {
    const unico = randomUUID();
    await ubicar(unico, A_300_M);
    const eventos = Array.from({ length: 5 }, () => eventoPedidoConfirmado());

    await Promise.all(eventos.map((e) => publicar(rabbit.canal, e)));

    // Se espera a que el repartidor tenga su pedido y a que despacho registre los cinco. Antes la foto se tomaba
    // apenas los cinco tenían algún estado, y podía caer entre "reservo al repartidor" y "marco ASIGNADO".
    await esperarHasta(async () => ((await miAsignacion(unico)).body.pedido ? true : undefined));
    const estados = async () => {
      const lista = await Promise.all(eventos.map(async (e) => (await seguimiento(e.payload.pedido_id)).body.estado as string | undefined));
      return lista.every(Boolean) && lista.includes('ASIGNADO') ? lista : undefined;
    };
    const foto = await esperarHasta(estados);
    expect(foto.filter((e) => e === 'ASIGNADO')).toHaveLength(1);
    expect(foto.filter((e) => e === 'BUSCANDO_REPARTIDOR')).toHaveLength(4);
    // Y sigue así un rato después: nadie más se quedó con el mismo repartidor.
    await new Promise((r) => setTimeout(r, 300));
    expect(((await estados()) ?? []).filter((e) => e === 'ASIGNADO')).toHaveLength(1);
  });

  it('sin repartidores cerca queda BUSCANDO_REPARTIDOR y se asigna apenas uno se conecta cerca', async () => {
    await ubicar(randomUUID(), A_8_KM); // fuera del radio de 5 km
    const evento = eventoPedidoConfirmado(OBELISCO);
    await publicar(rabbit.canal, evento);
    await esperarEstado(evento.payload.pedido_id, 'BUSCANDO_REPARTIDOR');

    const nuevo = randomUUID();
    await ubicar(nuevo, A_1200_M);

    const s = await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');
    expect(s.repartidor.repartidor_id).toBe(nuevo);
  });

  it('un evento repetido no vuelve a asignar ni ocupa a otro repartidor', async () => {
    const primero = randomUUID();
    const segundo = randomUUID();
    await ubicar(primero, A_300_M);
    await ubicar(segundo, A_1200_M);
    const evento = eventoPedidoConfirmado();

    await publicar(rabbit.canal, evento);
    await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');
    await publicar(rabbit.canal, evento);
    await new Promise((r) => setTimeout(r, 500));

    expect((await seguimiento(evento.payload.pedido_id)).body.repartidor.repartidor_id).toBe(primero);
    expect((await miAsignacion(segundo)).body).toEqual({ pedido: null });
  });

  it('un mensaje que no cumple el contrato va a la DLQ', async () => {
    const id = await publicar(rabbit.canal, { event_type: 'pedido.confirmado.v1', payload: { pedido_id: 'x' } });

    expect(await buscarEnDlq(rabbit.canal, id)).toBeDefined();
  });

  describe('entrega', () => {
    it('el repartidor marca entregado: 204, queda libre y toma el siguiente pedido pendiente', async () => {
      const repartidor = randomUUID();
      await ubicar(repartidor, A_300_M);
      const primero = eventoPedidoConfirmado();
      const segundo = eventoPedidoConfirmado();
      await publicar(rabbit.canal, primero);
      await esperarEstado(primero.payload.pedido_id, 'ASIGNADO');
      await publicar(rabbit.canal, segundo);
      await esperarEstado(segundo.payload.pedido_id, 'BUSCANDO_REPARTIDOR');

      const res = await http().put(`/pedidos/${primero.payload.pedido_id}/entregado`).set('Authorization', bearer(repartidor, 'REPARTIDOR'));

      expect(res.status).toBe(204);
      expect((await seguimiento(primero.payload.pedido_id)).body).toMatchObject({ estado: 'ENTREGADO', eta: null });
      const s = await esperarEstado(segundo.payload.pedido_id, 'ASIGNADO');
      expect(s.repartidor.repartidor_id).toBe(repartidor);
    });

    it('repetirlo responde 204; otro repartidor recibe 404 y un CLIENTE 403', async () => {
      const repartidor = randomUUID();
      await ubicar(repartidor, A_300_M);
      const evento = eventoPedidoConfirmado();
      await publicar(rabbit.canal, evento);
      await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');
      const url = `/pedidos/${evento.payload.pedido_id}/entregado`;

      expect((await http().put(url).set('Authorization', bearer(randomUUID(), 'REPARTIDOR'))).status).toBe(404);
      expect((await http().put(url).set('Authorization', bearer(randomUUID(), 'CLIENTE'))).status).toBe(403);
      expect((await http().put(url).set('Authorization', bearer(repartidor, 'REPARTIDOR'))).status).toBe(204);
      expect((await http().put(url).set('Authorization', bearer(repartidor, 'REPARTIDOR'))).status).toBe(204);
      expect((await miAsignacion(repartidor)).body).toEqual({ pedido: null });
    });
  });

  describe('posiciones en vivo (Redis Pub/Sub)', () => {
    it('cada ubicación del repartidor asignado se publica en despacho:seguimiento:{pedidoId}', async () => {
      const repartidor = randomUUID();
      await ubicar(repartidor, A_1200_M);
      const evento = eventoPedidoConfirmado();
      await publicar(rabbit.canal, evento);
      await esperarEstado(evento.payload.pedido_id, 'ASIGNADO');

      const suscriptor = testRedis();
      const recibidos: unknown[] = [];
      suscriptor.on('message', (_canal, mensaje) => recibidos.push(JSON.parse(mensaje)));
      await suscriptor.subscribe(canalSeguimiento(evento.payload.pedido_id));

      await ubicar(repartidor, A_300_M);

      const [posicion] = await esperarHasta(() => (recibidos.length ? recibidos : undefined));
      suscriptor.disconnect();
      expect(contratoEventos('despacho.asyncapi.yaml').validar('PosicionEnVivo', posicion)).toEqual({ ok: true });
      expect(posicion).toMatchObject({ pedido_id: evento.payload.pedido_id, repartidor_id: repartidor, ...A_300_M });
    });
  });
});
