-- Fase 20 (docs/adr/016-calificaciones-y-propinas.md): quién entregó cada pedido y la calificación del cliente.
ALTER TABLE "pedidos" ADD COLUMN "repartidor_id" UUID;
ALTER TABLE "pedidos" ADD COLUMN "entregado_en" TIMESTAMPTZ(3);

CREATE TABLE "calificaciones" (
    "pedido_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "repartidor_id" UUID NOT NULL,
    "estrellas_comercio" SMALLINT NOT NULL,
    "comentario_comercio" TEXT,
    "estrellas_repartidor" SMALLINT NOT NULL,
    "comentario_repartidor" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calificaciones_pkey" PRIMARY KEY ("pedido_id"),
    -- Defensa en la base: las estrellas van de 1 a 5 aunque alguien saltee el contrato.
    CONSTRAINT "calificaciones_estrellas_comercio_check" CHECK ("estrellas_comercio" BETWEEN 1 AND 5),
    CONSTRAINT "calificaciones_estrellas_repartidor_check" CHECK ("estrellas_repartidor" BETWEEN 1 AND 5)
);

ALTER TABLE "calificaciones" ADD CONSTRAINT "calificaciones_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
