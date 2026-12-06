// La frontera HTTP de entrada (docs/adr/005-observabilidad.md): cada solicitud es un span SERVER que
// continúa el `traceparent` que trae (o empieza un recorrido), y la respuesta dice su número de guía.
import type { LoggerService } from '@nestjs/common';
import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { contextoDesde, tracer } from './telemetria';

// Tipos mínimos de Express (para no depender de @types/express en producción).
interface Req {
  method: string;
  originalUrl?: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
}
interface Res {
  statusCode: number;
  setHeader(nombre: string, valor: string): void;
  on(evento: 'finish' | 'close', fn: () => void): void;
}

/** Ruta sin la query (los ids sí quedan: sirven para buscar). */
const rutaDe = (req: Req) => (req.originalUrl ?? req.url).split('?')[0];

/**
 * Middleware de Express para `app.use(...)`, antes que cualquier otro: así hasta un 401 o un 404
 * tienen su span, su `X-Trace-Id` y su línea de log.
 */
export function middlewareTraza(logger: LoggerService) {
  return (req: Req, res: Res, next: () => void) => {
    const inicio = performance.now();
    const ruta = rutaDe(req);
    const padre = contextoDesde({ traceparent: req.headers.traceparent });
    const span = tracer().startSpan(`${req.method} ${ruta}`, {
      kind: SpanKind.SERVER,
      attributes: { 'http.request.method': req.method, 'url.path': ruta },
    }, padre);
    const ctx = trace.setSpan(padre, span);
    res.setHeader('x-trace-id', span.spanContext().traceId);

    let terminado = false;
    const terminar = () => {
      if (terminado) return;
      terminado = true;
      const estado = res.statusCode;
      span.setAttribute('http.response.status_code', estado);
      if (estado >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      // La línea de acceso se escribe dentro del span, para que lleve su trace_id.
      context.with(ctx, () =>
        logger.log(
          { mensaje: `${req.method} ${ruta} ${estado}`, metodo: req.method, ruta, estado, duracion_ms: Math.round(performance.now() - inicio) },
          'Http',
        ),
      );
      span.end();
    };
    res.on('finish', terminar);
    res.on('close', terminar);

    // Todo lo que sigue (leer el cuerpo JSON, guards, controlador) corre dentro del span. Node mantiene el
    // contexto aunque el cuerpo llegue en pedazos; lo verifica el test "aunque el cuerpo llegue en pedazos"
    // de services/pedidos/test/pedidos.outbox.spec.ts.
    context.with(ctx, next);
  };
}
