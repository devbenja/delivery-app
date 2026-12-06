// OpenTelemetry para todos los servicios (docs/adr/005-observabilidad.md).
//
// El trace_id es el "número de guía" de un recorrido; cada span es un "escaneo" en un servicio.
// Los spans se crean a mano en las fronteras (HTTP que entra, HTTP que sale, publicar y consumir
// eventos): así se ve exactamente dónde pasa la etiqueta de mano en mano.
import { randomBytes } from 'node:crypto';
import {
  Context,
  context,
  propagation,
  ROOT_CONTEXT,
  Span,
  SpanKind,
  SpanStatusCode,
  trace,
  TraceFlags,
  Attributes,
} from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, InMemorySpanExporter, ReadableSpan, SimpleSpanProcessor, SpanExporter, SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';

const TRACE_ID = /^[0-9a-f]{32}$/;
const INVALIDO = /^0+$/;

/**
 * Reparte cada span terminado a los exportadores registrados. En el SDK 2.x no se pueden agregar
 * procesadores después de crear el proveedor; con este "repartidor" sí (los tests suman uno en memoria).
 */
class Repartidor implements SpanProcessor {
  readonly procesadores: SpanProcessor[] = [];
  onStart(span: Parameters<SpanProcessor['onStart']>[0], ctx: Context) {
    for (const p of this.procesadores) p.onStart(span, ctx);
  }
  onEnd(span: ReadableSpan) {
    for (const p of this.procesadores) p.onEnd(span);
  }
  async forceFlush() {
    await Promise.all(this.procesadores.map((p) => p.forceFlush()));
  }
  async shutdown() {
    await Promise.all(this.procesadores.map((p) => p.shutdown()));
  }
}

let repartidor: Repartidor | undefined;

/**
 * Registra el proveedor de trazas de este proceso (una sola vez; repetirlo no hace nada).
 * Si `OTEL_EXPORTER_OTLP_ENDPOINT` está definido (p. ej. Jaeger en http://localhost:4318), manda los spans
 * por OTLP/HTTP. Si no, los spans igual existen (dan los trace_id de los logs) pero no se exportan.
 */
export function iniciarTelemetria(servicio: string, otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT): void {
  if (repartidor) return;
  repartidor = new Repartidor();
  if (otlpEndpoint) {
    const url = `${otlpEndpoint.replace(/\/$/, '')}/v1/traces`;
    repartidor.procesadores.push(new BatchSpanProcessor(new OTLPTraceExporter({ url })));
  }
  const proveedor = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': servicio }),
    spanProcessors: [repartidor],
  });
  // Registra también el propagador W3C (traceparent) y el manejador de contexto con AsyncLocalStorage,
  // que es lo que hace que el span activo "siga" a la solicitud a través de los await.
  proveedor.register();
}

/** Suma un exportador más (en los tests, uno en memoria para ver los spans terminados). */
export function agregarExportador(exportador: SpanExporter): void {
  if (!repartidor) throw new Error('Primero hay que llamar a iniciarTelemetria()');
  repartidor.procesadores.push(new SimpleSpanProcessor(exportador));
}

/** Para los tests: junta en memoria los spans que terminan desde ahora (con su padre, nombre y tipo). */
export function capturarSpans() {
  const exportador = new InMemorySpanExporter();
  agregarExportador(exportador);
  const resumen = (s: ReadableSpan) => ({
    nombre: s.name,
    trace_id: s.spanContext().traceId,
    span_id: s.spanContext().spanId,
    padre: s.parentSpanContext?.spanId,
  });
  return {
    spans: () => exportador.getFinishedSpans().map(resumen),
    limpiar: () => exportador.reset(),
  };
}

/** Los ids del span activo, o undefined si no hay ninguno. */
export function trazaActual(): { trace_id: string; span_id: string } | undefined {
  const ctx = trace.getActiveSpan()?.spanContext();
  if (!ctx || !trace.isSpanContextValid(ctx)) return undefined;
  return { trace_id: ctx.traceId, span_id: ctx.spanId };
}

/** El header `traceparent` del span activo: lo que se le pasa al siguiente tramo. */
export function traceparentActual(): string | undefined {
  if (!trazaActual()) return undefined;
  const portador: Record<string, string> = {};
  propagation.inject(context.active(), portador);
  return portador.traceparent;
}

/**
 * El contexto del que cuelga un span nuevo:
 * - el `traceparent` que llegó (HTTP o mensaje), si es válido;
 * - si no, el `trace_id` de un sobre de evento (mensajes viejos): mismo recorrido, padre desconocido;
 * - si tampoco, ninguno: el span empieza un recorrido nuevo.
 */
export function contextoDesde(origen: { traceparent?: unknown; traceId?: unknown }): Context {
  if (typeof origen.traceparent === 'string' && origen.traceparent) {
    const ctx = propagation.extract(ROOT_CONTEXT, { traceparent: origen.traceparent });
    const span = trace.getSpanContext(ctx);
    if (span && trace.isSpanContextValid(span)) return ctx;
  }
  if (typeof origen.traceId === 'string' && TRACE_ID.test(origen.traceId) && !INVALIDO.test(origen.traceId)) {
    return trace.setSpanContext(ROOT_CONTEXT, {
      traceId: origen.traceId,
      spanId: randomBytes(8).toString('hex'),
      traceFlags: TraceFlags.SAMPLED,
      isRemote: true,
    });
  }
  return ROOT_CONTEXT;
}

const TIPOS = {
  servidor: SpanKind.SERVER,
  cliente: SpanKind.CLIENT,
  productor: SpanKind.PRODUCER,
  consumidor: SpanKind.CONSUMER,
  interno: SpanKind.INTERNAL,
} as const;

export interface OpcionesSpan {
  tipo: keyof typeof TIPOS;
  /** De qué cuelga; por defecto, del span activo (o de nada). */
  padre?: Context;
  atributos?: Attributes;
}

export const tracer = () => trace.getTracer('delivery-app');

/**
 * Corre `fn` dentro de un span nuevo: todo lo que pase adentro (logs, eventos a la outbox, llamadas
 * a otros servicios) lleva su trace_id. Si `fn` falla, el span queda en ERROR y el error sigue de largo.
 */
export async function enSpan<T>(nombre: string, opciones: OpcionesSpan, fn: (span: Span) => Promise<T> | T): Promise<T> {
  const padre = opciones.padre ?? context.active();
  const span = tracer().startSpan(nombre, { kind: TIPOS[opciones.tipo], attributes: opciones.atributos }, padre);
  try {
    return await context.with(trace.setSpan(padre, span), () => fn(span));
  } catch (err) {
    marcarError(span, err);
    throw err;
  } finally {
    span.end();
  }
}

/** Marca en ERROR el span activo (si hay uno), p. ej. cuando un mensaje falla y se va a reintentar. */
export function marcarErrorActual(err: unknown): void {
  const span = trace.getActiveSpan();
  if (span) marcarError(span, err);
}

export function marcarError(span: Span, err: unknown): void {
  const e = err instanceof Error ? err : new Error(String(err));
  span.recordException(e);
  span.setStatus({ code: SpanStatusCode.ERROR, message: e.message });
}
