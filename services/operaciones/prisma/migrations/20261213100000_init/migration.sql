-- Fase 16: la torre de control. Mensajes de las DLQ y auditoría de las acciones de los administradores.

-- CreateEnum
CREATE TYPE "estado_mensaje" AS ENUM ('PENDIENTE', 'REPROCESADO', 'DESCARTADO');

-- CreateEnum
CREATE TYPE "motivo_falla" AS ENUM ('JSON_INVALIDO', 'EVENTO_DESCONOCIDO', 'FUERA_DE_CONTRATO', 'REINTENTOS_AGOTADOS', 'DESCONOCIDO');

-- CreateEnum
CREATE TYPE "accion_auditada" AS ENUM ('MENSAJE_REPROCESADO', 'MENSAJE_DESCARTADO');

-- CreateTable
CREATE TABLE "mensajes_fallidos" (
    "id" UUID NOT NULL,
    "clave_dedupe" CHAR(64) NOT NULL,
    "cola_origen" TEXT NOT NULL,
    "message_id" TEXT,
    "tipo" TEXT,
    "content_type" TEXT,
    "traceparent" TEXT,
    "event_type" TEXT,
    "event_id" TEXT,
    "motivo" "motivo_falla" NOT NULL,
    "error" TEXT,
    "intentos" INTEGER NOT NULL,
    "contenido" BYTEA NOT NULL,
    "fallo_en" TIMESTAMPTZ(3) NOT NULL,
    "recibido_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "estado" "estado_mensaje" NOT NULL DEFAULT 'PENDIENTE',
    "resuelto_en" TIMESTAMPTZ(3),
    "resuelto_por" UUID,

    CONSTRAINT "mensajes_fallidos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "accion" "accion_auditada" NOT NULL,
    "objetivo" TEXT NOT NULL,
    "nota" TEXT,
    "trace_id" CHAR(32),
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mensajes_fallidos_clave_dedupe_key" ON "mensajes_fallidos"("clave_dedupe");

-- CreateIndex
CREATE INDEX "mensajes_fallidos_estado_recibido_en_id_idx" ON "mensajes_fallidos"("estado", "recibido_en", "id");

-- CreateIndex
CREATE INDEX "mensajes_fallidos_cola_origen_estado_idx" ON "mensajes_fallidos"("cola_origen", "estado");

-- CreateIndex
CREATE INDEX "auditoria_creado_en_id_idx" ON "auditoria"("creado_en", "id");

-- El libro de actas con páginas numeradas: la base misma rechaza modificar o borrar la auditoría.
-- Ni un bug del servicio ni alguien con acceso a la aplicación pueden reescribir lo que hizo un administrador.
CREATE FUNCTION "auditoria_solo_agregar"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'La auditoría es de solo agregar: no se puede % una entrada', lower(TG_OP)
        USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "auditoria_sin_cambios"
    BEFORE UPDATE OR DELETE ON "auditoria"
    FOR EACH ROW EXECUTE FUNCTION "auditoria_solo_agregar"();

CREATE TRIGGER "auditoria_sin_truncate"
    BEFORE TRUNCATE ON "auditoria"
    FOR EACH STATEMENT EXECUTE FUNCTION "auditoria_solo_agregar"();
