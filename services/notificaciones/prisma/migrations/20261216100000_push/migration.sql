-- Fase 19: notificaciones push (docs/adr/015-notificaciones-push.md).

-- AlterEnum
ALTER TYPE "tipo_destinatario" ADD VALUE 'REPARTIDOR';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_LISTO';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_EN_CAMINO';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_ENTREGADO';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_CANCELADO';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_ASIGNADO';
ALTER TYPE "tipo_notificacion" ADD VALUE 'PEDIDO_PARA_RETIRAR';

-- CreateEnum
CREATE TYPE "plataforma" AS ENUM ('ios', 'android');
CREATE TYPE "estado_envio" AS ENUM ('PENDIENTE', 'ENVIADO', 'ENTREGADO', 'FALLIDO');

-- CreateTable
CREATE TABLE "pedidos" (
    "pedido_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "entrega_calle" TEXT NOT NULL,
    "repartidor_id" UUID,
    "asignado_en" TIMESTAMPTZ(3),
    "listo" BOOLEAN NOT NULL DEFAULT false,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pedidos_pkey" PRIMARY KEY ("pedido_id")
);

CREATE TABLE "dispositivos" (
    "token" TEXT NOT NULL,
    "usuario_id" UUID NOT NULL,
    "rol" "tipo_destinatario" NOT NULL,
    "plataforma" "plataforma" NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visto_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispositivos_pkey" PRIMARY KEY ("token")
);

CREATE TABLE "preferencias" (
    "usuario_id" UUID NOT NULL,
    "tipo" "tipo_notificacion" NOT NULL,
    "activa" BOOLEAN NOT NULL,

    CONSTRAINT "preferencias_pkey" PRIMARY KEY ("usuario_id", "tipo")
);

CREATE TABLE "envios" (
    "id" UUID NOT NULL,
    "notificacion_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "estado" "estado_envio" NOT NULL DEFAULT 'PENDIENTE',
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "proximo_intento_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ticket_id" TEXT,
    "enviado_en" TIMESTAMPTZ(3),
    "error" TEXT,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "envios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dispositivos_usuario_id_visto_en_idx" ON "dispositivos"("usuario_id", "visto_en");
CREATE INDEX "envios_estado_proximo_intento_en_idx" ON "envios"("estado", "proximo_intento_en");
CREATE INDEX "envios_notificacion_id_idx" ON "envios"("notificacion_id");

-- AddForeignKey
ALTER TABLE "envios" ADD CONSTRAINT "envios_notificacion_id_fkey" FOREIGN KEY ("notificacion_id") REFERENCES "notificaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
