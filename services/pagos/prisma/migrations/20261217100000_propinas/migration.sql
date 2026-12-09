-- Fase 20 (docs/adr/016-calificaciones-y-propinas.md): la propina es un Pago con concepto PROPINA.
CREATE TYPE "ConceptoPago" AS ENUM ('PEDIDO', 'PROPINA');

ALTER TABLE "pagos" ADD COLUMN "concepto" "ConceptoPago" NOT NULL DEFAULT 'PEDIDO';
ALTER TABLE "pagos" ADD COLUMN "repartidor_id" UUID;

-- Antes: un solo pago vigente (PENDIENTE o APROBADO) por pedido. Ahora: uno por pedido y concepto, así un pedido
-- pagado admite también una propina (y una sola).
DROP INDEX "pagos_un_pago_vigente_por_pedido";
CREATE UNIQUE INDEX "pagos_un_pago_vigente_por_pedido" ON "pagos"("pedido_id", "concepto") WHERE "estado" IN ('PENDIENTE', 'APROBADO');

-- Una propina siempre tiene a quién va; un pago de pedido, nunca.
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_repartidor_segun_concepto_check"
  CHECK (("concepto" = 'PROPINA') = ("repartidor_id" IS NOT NULL));

CREATE INDEX "pagos_repartidor_id_creado_en_idx" ON "pagos"("repartidor_id", "creado_en" DESC);
