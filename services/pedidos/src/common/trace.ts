import { randomBytes } from 'node:crypto';
import { trazaActual } from '@delivery/shared';

/**
 * El trace_id del recorrido en curso (docs/adr/005-observabilidad.md). El middleware de trazas ya
 * continuó el `traceparent` que llegó (o empezó uno nuevo), así que dentro de una solicitud siempre hay;
 * fuera de una (p. ej. un barrido programado) se inventa uno.
 */
export function traceIdActual(): string {
  return trazaActual()?.trace_id ?? randomBytes(16).toString('hex');
}
