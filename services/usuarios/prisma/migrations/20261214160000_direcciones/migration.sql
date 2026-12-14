-- Fase 25: la libreta de direcciones del cliente (contracts/api/usuarios.openapi.yaml v0.5.0, docs/adr/020-direcciones-del-cliente.md).

-- CreateTable
CREATE TABLE "direcciones" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "calle" TEXT NOT NULL,
    "referencia" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "predeterminada" BOOLEAN NOT NULL DEFAULT false,
    "creada_en" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "direcciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "direcciones_usuario_id_idx" ON "direcciones"("usuario_id");

-- Una sola predeterminada por cliente. Es un índice parcial: solo mira las filas marcadas. Prisma no sabe
-- declararlos en schema.prisma, por eso vive únicamente aquí.
CREATE UNIQUE INDEX "direcciones_una_predeterminada" ON "direcciones"("usuario_id") WHERE "predeterminada";

-- AddForeignKey
ALTER TABLE "direcciones" ADD CONSTRAINT "direcciones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
