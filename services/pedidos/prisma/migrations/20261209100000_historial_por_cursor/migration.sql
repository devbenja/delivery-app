-- Fase 13: historial con paginación por cursor (GET /pedidos).
-- La consulta es "los de este cliente (o comercio), del más nuevo al más viejo, después de este marcapáginas":
-- un índice con el mismo orden (creado_en DESC, id DESC) la responde leyendo solo la página que se pide.
-- Reemplaza al índice simple por cliente_id: el nuevo empieza por cliente_id y sirve también para eso.
DROP INDEX "pedidos_cliente_id_idx";
CREATE INDEX "pedidos_cliente_id_creado_en_id_idx" ON "pedidos"("cliente_id", "creado_en" DESC, "id" DESC);
CREATE INDEX "pedidos_comercio_id_creado_en_id_idx" ON "pedidos"("comercio_id", "creado_en" DESC, "id" DESC);
