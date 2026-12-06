-- Fase 11: los pedidos en curso de un comercio (GET /pedidos/activos).
CREATE INDEX "pedidos_comercio_id_estado_creado_en_idx" ON "pedidos"("comercio_id", "estado", "creado_en");
