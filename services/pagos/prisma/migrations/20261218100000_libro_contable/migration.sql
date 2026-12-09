-- Fase 21 (docs/adr/017-libro-contable.md): el libro contable de doble entrada.

-- El cobro de un pedido guarda su costo de envío: con él se anota la ganancia de la entrega.
ALTER TABLE "pagos" ADD COLUMN "costo_envio_centavos" INTEGER;

CREATE TYPE "TipoAsiento" AS ENUM ('ENTREGA', 'PROPINA');

CREATE TABLE "asientos" (
    "id" UUID NOT NULL,
    "tipo" "TipoAsiento" NOT NULL,
    "origen" TEXT NOT NULL,
    "pedido_id" UUID NOT NULL,
    "repartidor_id" UUID NOT NULL,
    "moneda" CHAR(3) NOT NULL,
    "revierte_a" UUID,
    "motivo" TEXT,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asientos_pkey" PRIMARY KEY ("id"),
    -- Una reversa apunta a un asiento que existe; un asiento no se revierte a sí mismo.
    CONSTRAINT "asientos_revierte_a_fkey" FOREIGN KEY ("revierte_a") REFERENCES "asientos"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "asientos_no_se_revierte_a_si_mismo_check" CHECK ("revierte_a" IS NULL OR "revierte_a" <> "id"),
    -- Solo una reversa lleva motivo, y siempre lo lleva.
    CONSTRAINT "asientos_motivo_solo_en_reversas_check" CHECK (("revierte_a" IS NULL) = ("motivo" IS NULL))
);

CREATE TABLE "movimientos" (
    "id" BIGSERIAL NOT NULL,
    "asiento_id" UUID NOT NULL,
    "cuenta" TEXT NOT NULL,
    "monto_centavos" INTEGER NOT NULL,

    CONSTRAINT "movimientos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "movimientos_asiento_id_fkey" FOREIGN KEY ("asiento_id") REFERENCES "asientos"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "movimientos_monto_no_cero_check" CHECK ("monto_centavos" <> 0),
    CONSTRAINT "movimientos_cuenta_check" CHECK ("cuenta" ~ '^(REPARTIDOR:[0-9a-f-]{36}|PLATAFORMA:(ENVIOS|COMISIONES|PROPINAS))$')
);

CREATE UNIQUE INDEX "asientos_origen_key" ON "asientos"("origen");
CREATE UNIQUE INDEX "asientos_revierte_a_key" ON "asientos"("revierte_a");
CREATE INDEX "asientos_creado_en_idx" ON "asientos"("creado_en");
CREATE INDEX "asientos_pedido_id_idx" ON "asientos"("pedido_id");
CREATE INDEX "movimientos_cuenta_asiento_id_idx" ON "movimientos"("cuenta", "asiento_id");
CREATE INDEX "movimientos_asiento_id_idx" ON "movimientos"("asiento_id");

-- Inmutable: lo anotado no se edita ni se borra. Para corregir, se anota una reversa.
CREATE FUNCTION "libro_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El libro contable no se edita ni se borra (%): se compensa con una reversa', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "asientos_inmutables" BEFORE UPDATE OR DELETE ON "asientos"
  FOR EACH ROW EXECUTE FUNCTION "libro_inmutable"();
CREATE TRIGGER "movimientos_inmutables" BEFORE UPDATE OR DELETE ON "movimientos"
  FOR EACH ROW EXECUTE FUNCTION "libro_inmutable"();
CREATE TRIGGER "asientos_sin_truncate" BEFORE TRUNCATE ON "asientos"
  FOR EACH STATEMENT EXECUTE FUNCTION "libro_inmutable"();
CREATE TRIGGER "movimientos_sin_truncate" BEFORE TRUNCATE ON "movimientos"
  FOR EACH STATEMENT EXECUTE FUNCTION "libro_inmutable"();

-- La balanza: al confirmar la transacción, cada asiento tiene al menos dos movimientos y suman cero.
-- Es diferido (DEFERRABLE INITIALLY DEFERRED) porque el asiento y sus movimientos se insertan por partes.
CREATE FUNCTION "libro_cuadra"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- En "movimientos" el asiento es asiento_id; en "asientos", su id. (NEW."asiento_id" daría error en "asientos".)
  v_asiento UUID := COALESCE(to_jsonb(NEW)->>'asiento_id', to_jsonb(NEW)->>'id')::uuid;
  v_suma BIGINT;
  v_cantidad INTEGER;
BEGIN
  SELECT COALESCE(SUM("monto_centavos"), 0), COUNT(*) INTO v_suma, v_cantidad
    FROM "movimientos" WHERE "asiento_id" = v_asiento;
  IF v_cantidad < 2 OR v_suma <> 0 THEN
    RAISE EXCEPTION 'El asiento % no suma cero (suma %, % movimientos)', v_asiento, v_suma, v_cantidad
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "asientos_cuadran" AFTER INSERT ON "asientos"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "libro_cuadra"();
CREATE CONSTRAINT TRIGGER "movimientos_cuadran" AFTER INSERT ON "movimientos"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "libro_cuadra"();
