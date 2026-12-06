-- Observabilidad (docs/adr/005-observabilidad.md): cada evento de la outbox recuerda el span que lo
-- guardó, para que la publicación (que la hace el trabajador después) siga el mismo recorrido.
-- Las filas viejas quedan en NULL: se publican con el trace_id de su sobre.
ALTER TABLE "outbox_events" ADD COLUMN "traceparent" TEXT;
