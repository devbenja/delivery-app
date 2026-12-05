import { randomBytes } from 'node:crypto';

// Header W3C: traceparent = versión-traceId(32 hex)-spanId(16 hex)-flags
const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

/** Reutiliza el trace_id del header `traceparent` si es válido; si no, genera uno nuevo. */
export function traceIdDesde(traceparent?: string): string {
  const match = traceparent?.trim().toLowerCase().match(TRACEPARENT);
  if (match && !/^0+$/.test(match[1])) return match[1];
  return randomBytes(16).toString('hex');
}
