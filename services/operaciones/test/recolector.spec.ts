// El recolector vacía las DLQ en la tabla mensajes_fallidos (contracts/events/operaciones.asyncapi.yaml).
// La oficina de cartas sin destino: cada carta se archiva con su nota y recién después sale del buzón.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import { PrismaClient } from '../src/generated/prisma/client';
import { aLaDlq, COLA_A, COLA_B, conectarRabbit, esperarHasta, sobre, startApp, testDb, TRACEPARENT } from './support/helpers';

describe('recolector de DLQ', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let rabbit: { conexion: ChannelModel; canal: ConfirmChannel };

  beforeAll(async () => {
    rabbit = await conectarRabbit();
    app = await startApp();
    db = testDb();
  });
  beforeEach(() => db.mensajeFallido.deleteMany());
  afterAll(async () => {
    await app?.close();
    await rabbit?.conexion.close();
    await db?.$disconnect();
  });

  const guardado = (messageId: string) => esperarHasta(() => db.mensajeFallido.findFirst({ where: { messageId } }));

  it('archiva el mensaje con su nota, sus propiedades y el cuerpo byte por byte', async () => {
    const evento = sobre('pago.aprobado.v1');
    const falloEn = '2026-12-07T15:00:00.000Z';
    const id = await aLaDlq(rabbit.canal, COLA_A, evento, {
      'x-motivo': 'REINTENTOS_AGOTADOS',
      'x-error': 'connect ECONNREFUSED',
      'x-cola-origen': COLA_A,
      'x-fallo-en': falloEn,
      'x-intentos': 3,
      traceparent: TRACEPARENT,
    });

    const m = await guardado(id);
    expect(m).toMatchObject({
      colaOrigen: COLA_A,
      motivo: 'REINTENTOS_AGOTADOS',
      error: 'connect ECONNREFUSED',
      intentos: 3,
      eventType: 'pago.aprobado.v1',
      eventId: evento.event_id,
      traceparent: TRACEPARENT,
      contentType: 'application/json',
      tipo: 'evento',
      estado: 'PENDIENTE',
      resueltoEn: null,
      resueltoPor: null,
    });
    expect(m.falloEn.toISOString()).toBe(falloEn);
    expect(Buffer.from(m.contenido).equals(Buffer.from(JSON.stringify(evento)))).toBe(true);
  });

  it('lo saca de RabbitMQ (ack) recién después de guardarlo', async () => {
    const id = await aLaDlq(rabbit.canal, COLA_B, sobre());
    await guardado(id);

    await esperarHasta(async () => ((await rabbit.canal.checkQueue(`${COLA_B}.dlq`)).messageCount === 0 ? true : undefined));
  });

  it('un mensaje que llegó por el camino viejo (sin nota) queda como DESCONOCIDO, 1 intento', async () => {
    const antes = Date.now();
    const id = await aLaDlq(rabbit.canal, COLA_A, sobre(), {});

    const m = await guardado(id);
    expect(m).toMatchObject({ motivo: 'DESCONOCIDO', error: null, intentos: 1, colaOrigen: COLA_A, traceparent: null });
    // Sin x-fallo-en, la hora de la falla es cuando lo recibió operaciones.
    expect(m.falloEn.getTime()).toBeGreaterThanOrEqual(antes - 1000);
  });

  it('un motivo que no está en el contrato también queda como DESCONOCIDO', async () => {
    const id = await aLaDlq(rabbit.canal, COLA_A, sobre(), { 'x-motivo': 'SE_ME_OCURRIO', 'x-intentos': 'tres' });

    expect(await guardado(id)).toMatchObject({ motivo: 'DESCONOCIDO', intentos: 1 });
  });

  it('un cuerpo que no es JSON se guarda igual, sin event_type ni event_id', async () => {
    const crudo = Buffer.from([0x7b, 0x00, 0xff, 0x6e, 0x6f]); // "{", un byte nulo, basura: ni siquiera es UTF-8
    const id = await aLaDlq(rabbit.canal, COLA_A, crudo, { 'x-motivo': 'JSON_INVALIDO', 'x-error': 'Unexpected token', 'x-cola-origen': COLA_A, 'x-fallo-en': new Date().toISOString(), 'x-intentos': 1 });

    const m = await guardado(id);
    expect(m).toMatchObject({ motivo: 'JSON_INVALIDO', eventType: null, eventId: null });
    expect(Buffer.from(m.contenido).equals(crudo)).toBe(true);
  });

  it('la cola de origen sale de la DLQ donde llegó, no de lo que diga el header', async () => {
    const id = await aLaDlq(rabbit.canal, COLA_B, sobre(), { 'x-motivo': 'FUERA_DE_CONTRATO', 'x-cola-origen': 'pagos.cobros-reales', 'x-fallo-en': new Date().toISOString(), 'x-intentos': 1 });

    expect(await guardado(id)).toMatchObject({ colaOrigen: COLA_B });
  });

  it('si RabbitMQ reentrega el mismo mensaje (misma cola, cuerpo y x-fallo-en), no se duplica', async () => {
    const evento = sobre();
    const headers = { 'x-motivo': 'FUERA_DE_CONTRATO', 'x-cola-origen': COLA_A, 'x-fallo-en': new Date().toISOString(), 'x-intentos': 1 };
    const id = await aLaDlq(rabbit.canal, COLA_A, evento, headers);
    await aLaDlq(rabbit.canal, COLA_A, evento, headers, id);
    await guardado(id);
    // Un mensaje cualquiera después: cuando se guardó, el repetido ya se procesó (prefetch en orden).
    const testigo = await aLaDlq(rabbit.canal, COLA_A, sobre());
    await guardado(testigo);

    expect(await db.mensajeFallido.count({ where: { messageId: id } })).toBe(1);
  });

  it('el mismo cuerpo que vuelve a fallar más tarde (otro x-fallo-en) es otra entrada', async () => {
    const evento = sobre();
    const id = randomUUID();
    await aLaDlq(rabbit.canal, COLA_A, evento, { 'x-motivo': 'REINTENTOS_AGOTADOS', 'x-fallo-en': '2026-12-07T15:00:00.000Z', 'x-intentos': 3 }, id);
    await aLaDlq(rabbit.canal, COLA_A, evento, { 'x-motivo': 'REINTENTOS_AGOTADOS', 'x-fallo-en': '2026-12-07T16:00:00.000Z', 'x-intentos': 3 }, id);

    await esperarHasta(async () => ((await db.mensajeFallido.count({ where: { messageId: id } })) === 2 ? true : undefined));
  });
});
