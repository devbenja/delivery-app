-- Fase 14: el total del pedido incluye el envío cotizado por despacho (docs/adr/010-cotizacion-de-envio.md).
-- subtotal = los productos; costo_envio = lo cotizado, sin recalcular; total = subtotal + costo_envio.
-- Los pedidos anteriores no tenían envío: su subtotal es su total y su envío, 0.
ALTER TABLE "pedidos" ADD COLUMN "subtotal_centavos" INTEGER;
UPDATE "pedidos" SET "subtotal_centavos" = "total_centavos";
ALTER TABLE "pedidos" ALTER COLUMN "subtotal_centavos" SET NOT NULL;
ALTER TABLE "pedidos" ADD COLUMN "costo_envio_centavos" INTEGER NOT NULL DEFAULT 0;
