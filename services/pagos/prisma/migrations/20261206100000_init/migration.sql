-- CreateEnum
CREATE TYPE "EstadoPago" AS ENUM ('PENDIENTE', 'APROBADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "EstadoClave" AS ENUM ('EN_PROCESO', 'COMPLETADA');

-- CreateTable
CREATE TABLE "pagos" (
    "id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "estado" "EstadoPago" NOT NULL,
    "monto_centavos" INTEGER NOT NULL,
    "moneda" CHAR(3) NOT NULL,
    "tarjeta_marca" TEXT,
    "tarjeta_ultimos4" CHAR(4),
    "autorizacion" TEXT,
    "motivo_rechazo" TEXT,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pagos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claves_idempotencia" (
    "cliente_id" UUID NOT NULL,
    "clave" UUID NOT NULL,
    "huella" CHAR(64) NOT NULL,
    "estado" "EstadoClave" NOT NULL,
    "pago_id" UUID,
    "codigo_http" INTEGER,
    "respuesta" JSONB,
    "bloqueada_hasta" TIMESTAMPTZ(3) NOT NULL,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "claves_idempotencia_pkey" PRIMARY KEY ("cliente_id","clave")
);

-- CreateIndex
CREATE INDEX "pagos_pedido_id_idx" ON "pagos"("pedido_id");

-- CreateIndex
CREATE INDEX "claves_idempotencia_expira_en_idx" ON "claves_idempotencia"("expira_en");


-- Un pedido admite un solo pago PENDIENTE o APROBADO (los RECHAZADO no cuentan: se puede reintentar con otra tarjeta).
-- Es la segunda red de seguridad contra cobros dobles: aunque llegaran dos claves de idempotencia distintas
-- para el mismo pedido, la base rechaza el segundo pago. Prisma no sabe expresar un índice parcial en el schema.
CREATE UNIQUE INDEX "pagos_un_pago_vigente_por_pedido" ON "pagos"("pedido_id") WHERE "estado" IN ('PENDIENTE', 'APROBADO');
