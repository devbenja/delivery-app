-- CreateEnum
CREATE TYPE "tipo_destinatario" AS ENUM ('CLIENTE', 'COMERCIO');

-- CreateEnum
CREATE TYPE "tipo_notificacion" AS ENUM ('PEDIDO_RECIBIDO', 'PEDIDO_NUEVO');

-- CreateTable
CREATE TABLE "notificaciones" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "trace_id" CHAR(32) NOT NULL,
    "destinatario_id" UUID NOT NULL,
    "destinatario_tipo" "tipo_destinatario" NOT NULL,
    "tipo" "tipo_notificacion" NOT NULL,
    "pedido_id" UUID NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensaje" TEXT NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificaciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notificaciones_destinatario_id_creado_en_idx" ON "notificaciones"("destinatario_id", "creado_en");

-- CreateIndex
CREATE UNIQUE INDEX "notificaciones_event_id_destinatario_id_key" ON "notificaciones"("event_id", "destinatario_id");

