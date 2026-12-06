// El "número de guía" (docs/adr/005-observabilidad.md): spans que continúan el traceparent que llega.
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { agregarExportador, contextoDesde, enSpan, filaOutbox, iniciarTelemetria, traceparentActual, trazaActual } from '../src';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_PADRE = '00f067aa0ba902b7';
const TRACEPARENT = `00-${TRACE}-${SPAN_PADRE}-01`;

describe('trazas', () => {
  const exportador = new InMemorySpanExporter();

  beforeAll(() => {
    iniciarTelemetria('prueba');
    iniciarTelemetria('prueba'); // repetirlo no rompe nada
    agregarExportador(exportador);
  });
  beforeEach(() => exportador.reset());

  it('fuera de un span no hay traza activa', () => {
    expect(trazaActual()).toBeUndefined();
    expect(traceparentActual()).toBeUndefined();
  });

  it('un span hijo continúa el traceparent que llega: mismo trace id, cuelga del span que lo mandó', async () => {
    let dentro: ReturnType<typeof trazaActual>;
    await enSpan('POST /pedidos', { tipo: 'servidor', padre: contextoDesde({ traceparent: TRACEPARENT }) }, async () => {
      await new Promise((r) => setTimeout(r, 5)); // el contexto sobrevive a un await
      dentro = trazaActual();
    });

    expect(dentro!.trace_id).toBe(TRACE);
    expect(dentro!.span_id).toMatch(/^[0-9a-f]{16}$/);
    expect(dentro!.span_id).not.toBe(SPAN_PADRE);

    const [span] = exportador.getFinishedSpans();
    expect(span.name).toBe('POST /pedidos');
    expect(span.kind).toBe(SpanKind.SERVER);
    expect(span.parentSpanContext?.spanId).toBe(SPAN_PADRE);
    expect(span.resource.attributes['service.name']).toBe('prueba');
  });

  it('dentro de un span, traceparentActual es el del span (para pasárselo al siguiente)', async () => {
    await enSpan('tramo', { tipo: 'cliente', padre: contextoDesde({ traceparent: TRACEPARENT }) }, async () => {
      const t = trazaActual()!;
      expect(traceparentActual()).toBe(`00-${t.trace_id}-${t.span_id}-01`);
    });
  });

  it('sin traceparent pero con el trace_id de un sobre (mensaje viejo), sigue el mismo recorrido', async () => {
    let dentro: ReturnType<typeof trazaActual>;
    await enSpan('consumir', { tipo: 'consumidor', padre: contextoDesde({ traceId: TRACE }) }, async () => {
      dentro = trazaActual();
    });
    expect(dentro!.trace_id).toBe(TRACE);
  });

  it('un traceparent inválido o vacío empieza un recorrido nuevo', async () => {
    for (const malo of ['basura', `00-${'0'.repeat(32)}-${SPAN_PADRE}-01`, '']) {
      let dentro: ReturnType<typeof trazaActual>;
      await enSpan('x', { tipo: 'servidor', padre: contextoDesde({ traceparent: malo, traceId: 'tampoco-sirve' }) }, async () => {
        dentro = trazaActual();
      });
      expect(dentro!.trace_id).toMatch(/^[0-9a-f]{32}$/);
      expect(dentro!.trace_id).not.toBe('0'.repeat(32));
    }
  });

  it('si la función falla, el span queda en ERROR con la excepción y el error sigue de largo', async () => {
    await expect(
      enSpan('falla', { tipo: 'interno' }, async () => {
        throw new Error('se cayó la pasarela');
      }),
    ).rejects.toThrow('se cayó la pasarela');

    const [span] = exportador.getFinishedSpans();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.events.some((e) => e.name === 'exception')).toBe(true);
  });

  describe('filaOutbox recuerda el traceparent', () => {
    const base = { eventType: 'x.v1', aggregateType: 'pedido', aggregateId: '0b6f1c1e-6a7c-4a59-9d2b-6f3e8f2a1c10', payload: {} };

    it('dentro de un span: el trace_id del sobre y el traceparent guardado son los del span', async () => {
      await enSpan('POST /pedidos', { tipo: 'servidor', padre: contextoDesde({ traceparent: TRACEPARENT }) }, async () => {
        const fila = filaOutbox(base);
        expect((fila.payload as { trace_id: string }).trace_id).toBe(TRACE);
        expect(fila.traceparent).toBe(traceparentActual());
      });
    });

    it('fuera de un span: usa el traceId que le pasan y no guarda traceparent', () => {
      const fila = filaOutbox({ ...base, traceId: TRACE });
      expect((fila.payload as { trace_id: string }).trace_id).toBe(TRACE);
      expect(fila.traceparent).toBeNull();
    });
  });
});
