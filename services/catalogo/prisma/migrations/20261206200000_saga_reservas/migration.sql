-- Saga del pedido (docs/adr/004-saga-del-pedido.md): reservas de stock y outbox de catálogo.

-- CreateEnum
CREATE TYPE "EstadoReserva" AS ENUM ('RESERVADA', 'RECHAZADA', 'LIBERADA', 'CANCELADA');

-- CreateTable
CREATE TABLE "reservas" (
    "pedido_id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "estado" "EstadoReserva" NOT NULL,
    "items" JSONB NOT NULL,
    "motivo" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reservas_pkey" PRIMARY KEY ("pedido_id")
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

-- El stock nunca puede quedar negativo: es la última red si algo se saltara la verificación.
ALTER TABLE "productos" ADD CONSTRAINT "productos_stock_no_negativo" CHECK ("stock" >= 0);
