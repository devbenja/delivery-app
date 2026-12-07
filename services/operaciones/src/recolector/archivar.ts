// Cómo se archiva una carta de la DLQ: de las propiedades AMQP y la nota del cartero a una fila de mensajes_fallidos.
import { createHash, randomUUID } from 'node:crypto';
import type { ConsumeMessage } from 'amqplib';
import { MOTIVOS_FALLA } from '@delivery/shared';
import type { Prisma } from '../generated/prisma/client';

const texto = (valor: unknown): string | null => (typeof valor === 'string' && valor !== '' ? valor : null);

/** Lee event_type y event_id del sobre, si el cuerpo es JSON (puede no serlo: justamente por eso falló). */
function sobreDe(contenido: Buffer): { eventType: string | null; eventId: string | null } {
  try {
    const sobre = JSON.parse(contenido.toString('utf8')) as Record<string, unknown> | null;
    return { eventType: texto(sobre?.event_type)?.slice(0, 200) ?? null, eventId: texto(sobre?.event_id)?.slice(0, 200) ?? null };
  } catch {
    return { eventType: null, eventId: null };
  }
}

/**
 * La fila a guardar para un mensaje que llegó a `dlq`. La cola de origen sale del nombre de la DLQ (no del header):
 * al reprocesar se publica ahí, y solo puede ser una cola cuya DLQ escuchamos.
 */
export function filaDe(dlq: string, msg: ConsumeMessage, ahora = new Date()): Prisma.MensajeFallidoCreateInput {
  const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
  const colaOrigen = dlq.replace(/\.dlq$/, '');
  const motivoHeader = texto(headers['x-motivo']);
  const motivo = MOTIVOS_FALLA.find((m) => m === motivoHeader) ?? 'DESCONOCIDO';
  const intentosHeader = Number(headers['x-intentos']);
  const falloHeader = texto(headers['x-fallo-en']);
  const falloEn = falloHeader && !Number.isNaN(Date.parse(falloHeader)) ? new Date(falloHeader) : ahora;

  // La clave de deduplicación: misma cola, mismo cuerpo y misma falla = la misma carta reentregada.
  // Sin x-fallo-en (camino viejo) no hay forma de reconocer una reentrega: cada llegada es una entrada nueva.
  const huella = createHash('sha256').update(colaOrigen).update('\n').update(msg.content).update('\n').update(falloHeader ?? randomUUID());

  return {
    id: randomUUID(),
    claveDedupe: huella.digest('hex'),
    colaOrigen,
    messageId: texto(msg.properties.messageId),
    tipo: texto(msg.properties.type),
    contentType: texto(msg.properties.contentType),
    traceparent: texto(headers.traceparent),
    ...sobreDe(msg.content),
    motivo,
    error: motivo === 'DESCONOCIDO' ? null : texto(headers['x-error'])?.slice(0, 2000) ?? null,
    intentos: Number.isInteger(intentosHeader) && intentosHeader >= 1 ? intentosHeader : 1,
    contenido: new Uint8Array(msg.content),
    falloEn,
  };
}
