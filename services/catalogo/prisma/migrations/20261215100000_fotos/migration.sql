-- Fase 18: fotos de productos y comercios (contracts/api/catalogo.openapi.yaml v0.4.0, docs/adr/014-fotos.md).
-- Los archivos viven en el almacenamiento S3 (MinIO en local); acá solo queda de quién es cada foto y en qué estado está.
CREATE TYPE "EstadoFoto" AS ENUM ('PENDIENTE', 'ACTIVA', 'BORRANDO');

CREATE TABLE "fotos" (
    "id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "producto_id" UUID,
    "estado" "EstadoFoto" NOT NULL,
    "tipo" TEXT NOT NULL,
    "bytes_grande" INTEGER NOT NULL,
    "bytes_miniatura" INTEGER NOT NULL,
    "vence_en" TIMESTAMPTZ(3) NOT NULL,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fotos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fotos_tipo_check" CHECK ("tipo" IN ('image/webp', 'image/jpeg'))
);

CREATE INDEX "fotos_producto_id_idx" ON "fotos"("producto_id");
CREATE INDEX "fotos_comercio_id_estado_idx" ON "fotos"("comercio_id", "estado");
CREATE INDEX "fotos_estado_vence_en_idx" ON "fotos"("estado", "vence_en");

-- Una sola foto ACTIVA por producto, y una sola foto del comercio ACTIVA por comercio. Lo hace cumplir la base:
-- dos confirmaciones a la vez no pueden dejar dos fotos "actuales".
CREATE UNIQUE INDEX "fotos_una_activa_por_producto" ON "fotos"("producto_id") WHERE "estado" = 'ACTIVA' AND "producto_id" IS NOT NULL;
CREATE UNIQUE INDEX "fotos_una_activa_por_comercio" ON "fotos"("comercio_id") WHERE "estado" = 'ACTIVA' AND "producto_id" IS NULL;
