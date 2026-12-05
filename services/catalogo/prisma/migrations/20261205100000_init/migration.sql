-- CreateTable
CREATE TABLE "productos" (
    "id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "precio_centavos" INTEGER NOT NULL,
    "moneda" CHAR(3) NOT NULL,
    "stock" INTEGER NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "productos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "productos_comercio_id_nombre_idx" ON "productos"("comercio_id", "nombre");

