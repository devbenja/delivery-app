// La frontera RabbitMQ (docs/adr/005-observabilidad.md): el `traceparent` viaja como header AMQP.
import { contextoDesde, enSpan, traceparentActual } from './telemetria';

/**
 * Publica dentro de un span PRODUCER que cuelga del `traceparent` guardado en la outbox (el de la
 * solicitud o el mensaje que causó el evento). `publicar` recibe los headers a poner en el mensaje.
 */
export function publicarConTraza(
  routingKey: string,
  sobre: { trace_id?: unknown },
  traceparentGuardado: string | null | undefined,
  publicar: (headers: Record<string, string>) => Promise<void>,
): Promise<void> {
  return enSpan(
    `publicar ${routingKey}`,
    {
      tipo: 'productor',
      padre: contextoDesde({ traceparent: traceparentGuardado, traceId: sobre.trace_id }),
      atributos: { 'messaging.system': 'rabbitmq', 'messaging.destination.name': routingKey },
    },
    () => {
      const traceparent = traceparentActual();
      return publicar(traceparent ? { traceparent } : {});
    },
  );
}

/**
 * Procesa un mensaje dentro de un span CONSUMER que continúa el `traceparent` del mensaje (o, si es un
 * mensaje viejo sin header, el `trace_id` de su sobre). Los logs y eventos que salgan llevan ese recorrido.
 */
export function consumirConTraza<T>(
  cola: string,
  headers: Record<string, unknown> | undefined,
  sobre: unknown,
  fn: () => Promise<T> | T,
): Promise<T> {
  const traceId = sobre && typeof sobre === 'object' ? (sobre as { trace_id?: unknown }).trace_id : undefined;
  const tipo = sobre && typeof sobre === 'object' ? (sobre as { event_type?: unknown }).event_type : undefined;
  return enSpan(
    `consumir ${typeof tipo === 'string' ? tipo : cola}`,
    {
      tipo: 'consumidor',
      padre: contextoDesde({ traceparent: headers?.traceparent, traceId }),
      atributos: { 'messaging.system': 'rabbitmq', 'messaging.destination.name': cola },
    },
    fn,
  );
}
