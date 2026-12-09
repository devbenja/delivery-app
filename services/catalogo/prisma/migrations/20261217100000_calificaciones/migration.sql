-- Fase 20 (docs/adr/016-calificaciones-y-propinas.md): el promedio precalculado de cada comercio.
CREATE TABLE "calificaciones_comercio" (
    "comercio_id" UUID NOT NULL,
    "suma" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calificaciones_comercio_pkey" PRIMARY KEY ("comercio_id"),
    CONSTRAINT "calificaciones_comercio_cantidad_check" CHECK ("cantidad" > 0 AND "suma" BETWEEN "cantidad" AND 5 * "cantidad")
);

CREATE TABLE "calificaciones_procesadas" (
    "pedido_id" UUID NOT NULL,
    "procesada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calificaciones_procesadas_pkey" PRIMARY KEY ("pedido_id")
);
