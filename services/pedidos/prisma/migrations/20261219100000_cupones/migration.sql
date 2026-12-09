-- Fase 22: cupones con límites de uso (docs/adr/018-cupones.md).

-- El pedido guarda lo que descontó el cupón y cuál fue.
ALTER TABLE "pedidos" ADD COLUMN "descuento_centavos" INTEGER NOT NULL DEFAULT 0,
                      ADD COLUMN "codigo_cupon" TEXT;
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_descuento_check" CHECK ("descuento_centavos" >= 0 AND "descuento_centavos" <= "subtotal_centavos");

CREATE TYPE "tipo_cupon" AS ENUM ('PORCENTAJE', 'MONTO_FIJO');

CREATE TABLE "cupones" (
    "id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "comercio_id" UUID,
    "tipo" "tipo_cupon" NOT NULL,
    "valor" INTEGER NOT NULL,
    "tope_centavos" INTEGER,
    "minimo_compra_centavos" INTEGER NOT NULL DEFAULT 0,
    "vigente_desde" TIMESTAMPTZ(3) NOT NULL,
    "vigente_hasta" TIMESTAMPTZ(3) NOT NULL,
    "limite_usos" INTEGER NOT NULL,
    "limite_por_cliente" INTEGER NOT NULL,
    "usos" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cupones_pkey" PRIMARY KEY ("id"),
    -- La última red contra la condición de carrera: nunca más usos que el límite, nunca menos de cero.
    CONSTRAINT "cupones_usos_check" CHECK ("usos" >= 0 AND "usos" <= "limite_usos"),
    CONSTRAINT "cupones_limites_check" CHECK ("limite_usos" >= 1 AND "limite_por_cliente" >= 1),
    CONSTRAINT "cupones_valor_check" CHECK ("valor" >= 1 AND ("tipo" <> 'PORCENTAJE' OR "valor" <= 100)),
    CONSTRAINT "cupones_tope_check" CHECK ("tope_centavos" IS NULL OR ("tipo" = 'PORCENTAJE' AND "tope_centavos" >= 1)),
    CONSTRAINT "cupones_minimo_check" CHECK ("minimo_compra_centavos" >= 0),
    CONSTRAINT "cupones_vigencia_check" CHECK ("vigente_hasta" > "vigente_desde"),
    CONSTRAINT "cupones_codigo_check" CHECK ("codigo" ~ '^[A-Z0-9][A-Z0-9-]{3,19}$')
);

CREATE UNIQUE INDEX "cupones_codigo_key" ON "cupones"("codigo");
CREATE INDEX "cupones_comercio_id_creado_en_idx" ON "cupones"("comercio_id", "creado_en" DESC);
CREATE INDEX "cupones_creado_en_idx" ON "cupones"("creado_en" DESC);

CREATE TABLE "canjes_cupones" (
    "id" UUID NOT NULL,
    "cupon_id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "descuento_centavos" INTEGER NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "devuelto_en" TIMESTAMPTZ(3),

    CONSTRAINT "canjes_cupones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "canjes_cupones_descuento_check" CHECK ("descuento_centavos" >= 0)
);

CREATE UNIQUE INDEX "canjes_cupones_pedido_id_key" ON "canjes_cupones"("pedido_id");
CREATE INDEX "canjes_cupones_cupon_id_cliente_id_idx" ON "canjes_cupones"("cupon_id", "cliente_id");

ALTER TABLE "canjes_cupones" ADD CONSTRAINT "canjes_cupones_cupon_id_fkey" FOREIGN KEY ("cupon_id") REFERENCES "cupones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- El canje nace con el pedido, en la misma transacción.
ALTER TABLE "canjes_cupones" ADD CONSTRAINT "canjes_cupones_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
