-- Saga del pedido (docs/adr/004-saga-del-pedido.md): estado PENDIENTE_PAGO, motivo de cancelación y plazo de pago.

-- AlterEnum
ALTER TYPE "estado_pedido" ADD VALUE 'PENDIENTE_PAGO' AFTER 'CREADO';

-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN "motivo_cancelacion" TEXT,
ADD COLUMN "vence_pago_en" TIMESTAMPTZ(3);

-- Los pedidos de antes de la saga reciben el mismo plazo (15 min desde que se crearon): como ya pasó,
-- el barrido los cancela al arrancar (PAGO_VENCIDO) y sus compensaciones corren como las de cualquier otro.
UPDATE "pedidos" SET "vence_pago_en" = "creado_en" + interval '15 minutes';
ALTER TABLE "pedidos" ALTER COLUMN "vence_pago_en" SET NOT NULL;

-- CreateIndex
CREATE INDEX "pedidos_estado_vence_pago_en_idx" ON "pedidos"("estado", "vence_pago_en");
