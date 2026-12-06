-- Saga del pedido (docs/adr/004-saga-del-pedido.md): reembolsos, pedidos cancelados y outbox de pagos.

-- AlterEnum
ALTER TYPE "EstadoPago" ADD VALUE 'REEMBOLSADO';

-- AlterTable
ALTER TABLE "pagos" ADD COLUMN "reembolsado_en" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "pedidos_cancelados" (
    "pedido_id" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "cancelado_en" TIMESTAMPTZ(3) NOT NULL,
    "registrado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pedidos_cancelados_pkey" PRIMARY KEY ("pedido_id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_seq_key" ON "outbox_events"("seq");

-- CreateIndex
CREATE INDEX "outbox_events_published_at_seq_idx" ON "outbox_events"("published_at", "seq");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_id_idx" ON "outbox_events"("aggregate_id");
