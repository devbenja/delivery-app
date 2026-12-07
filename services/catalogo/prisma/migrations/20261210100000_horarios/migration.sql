-- Fase 14: horario semanal de cada comercio, en hora de Managua (contracts/api/catalogo.openapi.yaml v0.2.0).
-- Una fila por comercio con la semana entera: se lee y se reemplaza siempre completa.
-- Sin fila = sin horario cargado = cerrado.
CREATE TABLE "horarios" (
    "comercio_id" UUID NOT NULL,
    "semana" JSONB NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "horarios_pkey" PRIMARY KEY ("comercio_id")
);
