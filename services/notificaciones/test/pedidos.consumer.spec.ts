// Tests de integración del consumidor contra contracts/events/notificaciones.asyncapi.yaml (v0.5.0)
// RabbitMQ y Postgres son reales (Testcontainers): se prueba el comportamiento de las colas, no un simulacro.
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { ChannelModel, ConfirmChannel } from 'amqplib';
import { contratoEventos } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  buscarEnDlq,
  COLA,
  COLA_DLQ,
  COLA_REINTENTO,
  COLAS_VIEJAS,
  conectarRabbit,
  cortarConexionDelServicio,
  dormir,
  esperarHasta,
  EXCHANGE,
  eventoPedidoConfirmado,
  eventos,
  publicar,
  publicarEvento,
  ROUTING_KEYS,
  REINTENTO_MS_TEST,
  startApp,
  testDb,
} from './support/helpers';

describe('Notificaciones: consumidor de los eventos del pedido', () => {
  let app: INestApplication | undefined;
  let db: PrismaClient;
  let conexion: ChannelModel;
  let canal: ConfirmChannel;

  beforeAll(async () => {
    ({ conexion, canal } = await conectarRabbit());
    db = testDb();
    app = await startApp();
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    await conexion?.close();
  });

  const avisosDe = (pedidoId: string) => db.notificacion.findMany({ where: { pedidoId }, orderBy: { destinatarioTipo: 'asc' } });
  const esperarAvisos = (pedidoId: string, cantidad: number) =>
    esperarHasta(async () => {
      const avisos = await avisosDe(pedidoId);
      return avisos.length === cantidad ? avisos : undefined;
    });

  /** Simula que la base "se cae": la tabla desaparece mientras dura `fn`. */
  async function conTablaCaida<T>(fn: () => Promise<T>): Promise<T> {
    await db.$executeRawUnsafe('ALTER TABLE notificaciones RENAME TO notificaciones_fuera_de_servicio');
    try {
      return await fn();
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE notificaciones_fuera_de_servicio RENAME TO notificaciones');
    }
  }

  describe('topología declarada como dice el contrato', () => {
    // assertQueue con argumentos distintos a los de una cola existente falla (PRECONDITION_FAILED):
    // si estas tres declaraciones pasan, las colas existen exactamente como las define el contrato.
    it.each([
      [COLA, { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': COLA_DLQ }],
      [COLA_REINTENTO, { 'x-message-ttl': REINTENTO_MS_TEST, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': COLA }],
      [COLA_DLQ, {}],
    ])('la cola %s es durable y tiene los argumentos del contrato', async (nombre, argumentos) => {
      const canalPrueba = await conexion.createChannel();
      try {
        await canalPrueba.assertQueue(nombre, { durable: true, arguments: argumentos });
      } finally {
        await canalPrueba.close().catch(() => undefined);
      }
    });

    it('la cola recibe los seis eventos del pedido (un enlace por routing key)', async () => {
      const base = inject('rabbitmqHttpUrl');
      const auth = { authorization: `Basic ${Buffer.from('guest:guest').toString('base64')}` };
      const enlaces = (await (await fetch(`${base}/api/exchanges/%2F/${EXCHANGE}/bindings/source`, { headers: auth })).json()) as { destination: string; routing_key: string }[];

      const propios = enlaces.filter((e) => e.destination === COLA).map((e) => e.routing_key);
      expect(propios.sort()).toEqual([...ROUTING_KEYS].sort());
    });

    it('al arrancar borra las colas de antes de v0.5.0', async () => {
      const canalPrueba = await conexion.createChannel();
      canalPrueba.on('error', () => undefined);
      try {
        await canalPrueba.checkQueue(COLAS_VIEJAS[0]);
        expect.fail('la cola vieja sigue existiendo');
      } catch (err) {
        expect((err as Error).message).toMatch(/NOT_FOUND/);
      }
    });
  });

  describe('camino feliz', () => {
    it('avisa al cliente y al comercio con los datos del pedido', async () => {
      const evento = eventoPedidoConfirmado();

      await publicar(canal, evento, evento.event_id);
      const [cliente, comercio] = await esperarAvisos(evento.payload.pedido_id, 2);

      expect(cliente).toMatchObject({
        destinatarioTipo: 'CLIENTE',
        destinatarioId: evento.payload.cliente_id,
        tipo: 'PEDIDO_RECIBIDO',
        titulo: 'Recibimos tu pedido',
        eventId: evento.event_id,
        traceId: evento.trace_id,
      });
      expect(cliente.mensaje).toContain('C$33.00');
      expect(comercio).toMatchObject({
        destinatarioTipo: 'COMERCIO',
        destinatarioId: evento.payload.comercio_id,
        tipo: 'PEDIDO_NUEVO',
        titulo: 'Tienes un pedido nuevo',
        eventId: evento.event_id,
      });
      expect(comercio.mensaje).toContain('Av. Siempre Viva 742');
    });

    it('un pedido sin pagar (pedido.creado.v1) no le avisa a nadie: la cocina solo se entera de pedidos pagados', async () => {
      const evento = { ...eventoPedidoConfirmado(), event_type: 'pedido.creado.v1' };

      canal.publish(EXCHANGE, 'pedido.creado.v1', Buffer.from(JSON.stringify(evento)), { persistent: true, messageId: evento.event_id });
      await canal.waitForConfirms();
      await dormir(800);

      expect(await db.notificacion.count({ where: { eventId: evento.event_id } })).toBe(0);
    });

    it('el aviso queda en el log JSON con el número de guía del mensaje (docs/adr/005)', async () => {
      const traceId = '0123456789abcdef0123456789abcdef';
      const evento = { ...eventoPedidoConfirmado(), trace_id: traceId };
      const lineas: string[] = [];
      const original = process.stdout.write.bind(process.stdout);
      const espia = vi.spyOn(process.stdout, 'write').mockImplementation((texto: string | Uint8Array, ...resto: unknown[]) => {
        lineas.push(String(texto));
        return original(texto as string, ...(resto as []));
      });
      const delRecorrido = () =>
        lineas.filter((l) => l.startsWith('{') && l.includes('📨')).map((l) => JSON.parse(l)).filter((l) => l.trace_id === traceId);
      try {
        await publicar(canal, evento, evento.event_id, { traceparent: `00-${traceId}-4444444444444444-01` });
        await esperarHasta(() => (delRecorrido().length >= 2 ? true : undefined));
      } finally {
        espia.mockRestore();
      }

      // Uno para el cliente y otro para el comercio, los dos con el número de guía y su propio span.
      const avisos = delRecorrido();
      expect(avisos).toHaveLength(2);
      for (const l of avisos) {
        expect(l).toMatchObject({ servicio: 'notificaciones', nivel: 'log' });
        expect(l.span_id).toMatch(/^[0-9a-f]{16}$/);
        expect(l.span_id).not.toBe('4444444444444444');
      }
    });

    it('un evento repetido (mismo event_id) no avisa dos veces', async () => {
      const evento = eventoPedidoConfirmado();

      await publicar(canal, evento, evento.event_id);
      await publicar(canal, evento, evento.event_id);
      await esperarAvisos(evento.payload.pedido_id, 2);
      await dormir(500); // tiempo de sobra para que se procese también la copia

      expect(await avisosDe(evento.payload.pedido_id)).toHaveLength(2);
      expect(await buscarEnDlq(canal, evento.event_id, 300)).toBeUndefined(); // el duplicado no es un error
    });
  });

  describe('los cambios del pedido (v0.5.0)', () => {
    /** Confirma un pedido (así notificaciones guarda su ficha) y devuelve sus datos. */
    async function pedidoConfirmado() {
      const evento = eventoPedidoConfirmado();
      await publicar(canal, evento, evento.event_id);
      await esperarAvisos(evento.payload.pedido_id, 2);
      const { pedido_id, cliente_id, comercio_id } = evento.payload;
      return { pedido_id, cliente_id, comercio_id };
    }
    const avisosA = (destinatarioId: string, pedidoId: string) => db.notificacion.findMany({ where: { destinatarioId, pedidoId }, orderBy: { creadoEn: 'asc' } });
    const esperarAvisosA = (destinatarioId: string, pedidoId: string, cantidad: number) =>
      esperarHasta(async () => {
        const avisos = await avisosA(destinatarioId, pedidoId);
        return avisos.length === cantidad ? avisos : undefined;
      });

    it('el recorrido completo: el repartidor sabe que tiene un pedido y cuándo retirarlo; el cliente, cada paso', async () => {
      const p = await pedidoConfirmado();
      const repartidor = randomUUID();

      await publicarEvento(canal, eventos.asignado(p, repartidor));
      const [asignado] = await esperarAvisosA(repartidor, p.pedido_id, 1);
      await publicarEvento(canal, eventos.listo(p));
      await esperarAvisosA(repartidor, p.pedido_id, 2);
      await publicarEvento(canal, eventos.retirado(p, repartidor));
      await publicarEvento(canal, eventos.entregado(p, repartidor));

      const cliente = await esperarAvisosA(p.cliente_id, p.pedido_id, 4);
      expect(cliente.map((a) => [a.tipo, a.destinatarioTipo, a.titulo])).toEqual([
        ['PEDIDO_RECIBIDO', 'CLIENTE', 'Recibimos tu pedido'],
        ['PEDIDO_LISTO', 'CLIENTE', 'Tu pedido está listo'],
        ['PEDIDO_EN_CAMINO', 'CLIENTE', 'Tu pedido va en camino'],
        ['PEDIDO_ENTREGADO', 'CLIENTE', '¡Llegó tu pedido!'],
      ]);
      expect(asignado).toMatchObject({ tipo: 'PEDIDO_ASIGNADO', destinatarioTipo: 'REPARTIDOR', titulo: 'Tienes un pedido para llevar' });
      expect((await avisosA(repartidor, p.pedido_id))[1]).toMatchObject({ tipo: 'PEDIDO_PARA_RETIRAR', titulo: 'Pasa a retirar el pedido' });
      // Retiro y entrega son del repartidor: a él no se le avisa lo que él mismo hizo.
      expect(await avisosA(repartidor, p.pedido_id)).toHaveLength(2);
      // El comercio solo recibió el "pedido nuevo".
      expect(await avisosA(p.comercio_id, p.pedido_id)).toHaveLength(1);
    });

    it('si el comercio lo terminó antes de que hubiera repartidor, el aviso de asignación ya dice que está listo', async () => {
      const p = await pedidoConfirmado();
      const repartidor = randomUUID();

      await publicarEvento(canal, eventos.listo(p));
      await esperarAvisosA(p.cliente_id, p.pedido_id, 2);
      await publicarEvento(canal, eventos.asignado(p, repartidor));

      const [aviso] = await esperarAvisosA(repartidor, p.pedido_id, 1);
      expect(aviso).toMatchObject({ tipo: 'PEDIDO_ASIGNADO', titulo: 'Tienes un pedido listo para retirar' });
    });

    it('al reasignar, avisa al repartidor nuevo; una cancelación después le llega solo a él', async () => {
      const p = await pedidoConfirmado();
      const [primero, segundo] = [randomUUID(), randomUUID()];

      await publicarEvento(canal, eventos.asignado(p, primero));
      await esperarAvisosA(primero, p.pedido_id, 1);
      await publicarEvento(canal, eventos.asignado(p, segundo));
      await esperarAvisosA(segundo, p.pedido_id, 1);
      await publicarEvento(canal, eventos.cancelado(p));

      const [cancelado] = await esperarAvisosA(segundo, p.pedido_id, 2).then((a) => a.slice(1));
      expect(cancelado).toMatchObject({ tipo: 'PEDIDO_CANCELADO', destinatarioTipo: 'REPARTIDOR', titulo: 'Se canceló el pedido que ibas a retirar' });
      const [alCliente] = await esperarAvisosA(p.cliente_id, p.pedido_id, 2).then((a) => a.slice(1));
      expect(alCliente).toMatchObject({ tipo: 'PEDIDO_CANCELADO', titulo: 'Tu pedido se canceló' });
      expect(alCliente.mensaje).toMatch(/comercio/i);
      expect(await avisosA(primero, p.pedido_id)).toHaveLength(1);
    });

    it('si el cliente mismo lo canceló, no se le avisa', async () => {
      const p = await pedidoConfirmado();
      const cancelado = eventos.cancelado(p, 'CANCELADO_POR_CLIENTE');

      await publicarEvento(canal, cancelado);
      await dormir(600);

      expect(await avisosA(p.cliente_id, p.pedido_id)).toHaveLength(1);
      expect(await buscarEnDlq(canal, cancelado.event_id, 200)).toBeUndefined();
    });

    it('un evento de un pedido que todavía no conoce espera (reintento) y se procesa cuando llega la confirmación', async () => {
      const confirmado = eventoPedidoConfirmado();
      const { pedido_id, cliente_id, comercio_id } = confirmado.payload;
      const repartidor = randomUUID();

      await publicarEvento(canal, eventos.asignado({ pedido_id, cliente_id, comercio_id }, repartidor));
      await esperarHasta(async () => ((await canal.checkQueue(COLA_REINTENTO)).messageCount === 1 ? true : undefined));
      await publicar(canal, confirmado, confirmado.event_id);

      await esperarAvisosA(repartidor, pedido_id, 1);
    });

    it('la asignación casi a la vez que la confirmación (lo normal: despacho asigna en milisegundos) no pasa por la sala de espera', async () => {
      const confirmado = eventoPedidoConfirmado();
      const { pedido_id, cliente_id, comercio_id } = confirmado.payload;
      const repartidor = randomUUID();
      const inicio = Date.now();

      await publicarEvento(canal, eventos.asignado({ pedido_id, cliente_id, comercio_id }, repartidor));
      await dormir(100);
      await publicar(canal, confirmado, confirmado.event_id);

      await esperarAvisosA(repartidor, pedido_id, 1);
      // Sin esperar los 400 ms de la cola de reintento (en producción, 5 s).
      expect(Date.now() - inicio).toBeLessThan(REINTENTO_MS_TEST + 100);
      expect((await canal.checkQueue(COLA_REINTENTO)).messageCount).toBe(0);
    });

    it('un evento repetido no avisa dos veces', async () => {
      const p = await pedidoConfirmado();
      const listo = eventos.listo(p);

      await publicarEvento(canal, listo);
      await publicarEvento(canal, listo);
      await esperarAvisosA(p.cliente_id, p.pedido_id, 2);
      await dormir(500);

      expect(await avisosA(p.cliente_id, p.pedido_id)).toHaveLength(2);
    });

    it('un event_type que el servicio no conoce va a la DLQ como FUERA_DE_CONTRATO', async () => {
      const p = await pedidoConfirmado();
      const raro = { ...eventos.listo(p), event_type: 'pedido.teletransportado.v1' };

      canal.publish(EXCHANGE, 'pedido.listo.v1', Buffer.from(JSON.stringify(raro)), { persistent: true, messageId: raro.event_id });
      await canal.waitForConfirms();

      const enDlq = await buscarEnDlq(canal, raro.event_id);
      expect(enDlq?.properties.headers).toMatchObject({ 'x-motivo': 'FUERA_DE_CONTRATO', 'x-cola-origen': COLA });
    });
  });

  describe('mensajes que no se pueden procesar → Dead Letter Queue', () => {
    it('JSON roto va directo a la DLQ, sin reintentos', async () => {
      const messageId = await publicar(canal, Buffer.from('{ esto no es json'));

      const enDlq = await buscarEnDlq(canal, messageId);

      expect(enDlq).toBeDefined();
      expect(enDlq!.content.toString()).toBe('{ esto no es json');
      // La nota del cartero (Fase 16): por qué falló, dónde y en el primer intento.
      expect(contratoEventos('operaciones.asyncapi.yaml').validar('HeadersMensajeFallido', enDlq!.properties.headers)).toEqual({ ok: true });
      expect(enDlq!.properties.headers).toMatchObject({ 'x-motivo': 'JSON_INVALIDO', 'x-cola-origen': COLA, 'x-intentos': 1 });
    });

    it('un evento que no cumple el contrato va a la DLQ y no genera avisos', async () => {
      const evento = eventoPedidoConfirmado();
      const { comercio_id: _omitido, ...sinComercio } = evento.payload;

      await publicar(canal, { ...evento, payload: sinComercio }, evento.event_id);
      const enDlq = await buscarEnDlq(canal, evento.event_id);

      expect(enDlq).toBeDefined();
      expect(enDlq!.properties.headers).toMatchObject({ 'x-motivo': 'FUERA_DE_CONTRATO', 'x-cola-origen': COLA });
      expect(enDlq!.properties.headers?.['x-error']).toMatch(/comercio_id/);
      expect(await avisosDe(evento.payload.pedido_id)).toHaveLength(0);
    });
  });

  describe('fallas transitorias → reintento con espera', () => {
    it('si la base falla, el mensaje espera en la cola de reintento y, cuando se recupera, avisa', async () => {
      const evento = eventoPedidoConfirmado();

      await conTablaCaida(async () => {
        await publicar(canal, evento, evento.event_id);
        // El primer intento falla y el mensaje pasa a la "sala de espera".
        await esperarHasta(async () => ((await canal.checkQueue(COLA_REINTENTO)).messageCount === 1 ? true : undefined));
      }); // ← la base "vuelve" antes de que venza la espera

      await esperarAvisos(evento.payload.pedido_id, 2);
      expect(await buscarEnDlq(canal, evento.event_id, 300)).toBeUndefined();
    });

    it('si falla los 3 intentos, va a la DLQ con el mensaje intacto, REINTENTOS_AGOTADOS y x-intentos = 3', async () => {
      const evento = eventoPedidoConfirmado();
      const inicio = Date.now();

      const enDlq = await conTablaCaida(async () => {
        await publicar(canal, evento, evento.event_id);
        return buscarEnDlq(canal, evento.event_id);
      });

      expect(enDlq).toBeDefined();
      expect(JSON.parse(enDlq!.content.toString())).toEqual(evento);
      const headers = enDlq!.properties.headers ?? {};
      expect(contratoEventos('operaciones.asyncapi.yaml').validar('HeadersMensajeFallido', headers)).toEqual({ ok: true });
      expect(headers).toMatchObject({ 'x-motivo': 'REINTENTOS_AGOTADOS', 'x-cola-origen': COLA, 'x-intentos': 3 });
      expect(headers['x-error']).not.toBe('');
      // Pasó por la sala de espera, pero no arrastra los headers que agrega RabbitMQ.
      expect(headers['x-death']).toBeUndefined();
      // Dos esperas en la sala de reintento: no reintentó "a lo loco".
      expect(Date.now() - inicio).toBeGreaterThanOrEqual(2 * REINTENTO_MS_TEST);
      await dormir(200);
      expect(await avisosDe(evento.payload.pedido_id)).toHaveLength(0);
    });
  });

  describe('conexión con RabbitMQ', () => {
    it('si se corta la conexión, el consumidor se reconecta solo y sigue procesando', async () => {
      // La API de administración tarda unos segundos en listar conexiones nuevas.
      await esperarHasta(async () => ((await cortarConexionDelServicio()) > 0 ? true : undefined), 15_000);
      const evento = eventoPedidoConfirmado();

      await publicar(canal, evento, evento.event_id);

      await esperarAvisos(evento.payload.pedido_id, 2);
    });
  });

  describe('servicio apagado', () => {
    it('los eventos publicados mientras está apagado esperan en la cola y se procesan al volver', async () => {
      await app!.close();
      app = undefined;
      const evento = eventoPedidoConfirmado();

      await publicar(canal, evento, evento.event_id);
      expect((await canal.checkQueue(COLA)).messageCount).toBe(1); // la carta espera en el buzón

      app = await startApp();
      await esperarAvisos(evento.payload.pedido_id, 2);
    });

    it('confirma (ack) cada mensaje procesado: al apagarse no queda nada pendiente en la cola', async () => {
      const evento = eventoPedidoConfirmado();
      await publicar(canal, evento, evento.event_id);
      await esperarAvisos(evento.payload.pedido_id, 2);

      await app!.close();
      app = undefined;

      // Un mensaje sin ack volvería a la cola al cerrarse la conexión del consumidor.
      expect((await canal.checkQueue(COLA)).messageCount).toBe(0);
      app = await startApp();
    });
  });
});
