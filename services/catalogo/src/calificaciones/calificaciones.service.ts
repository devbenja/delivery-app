// El promedio de estrellas de cada comercio (Fase 20, docs/adr/016-calificaciones-y-propinas.md).
// Es un dato precalculado, como el marcador de un partido: con cada gol se suma uno, no se vuelve a ver el
// partido entero. Aquí, con cada pedido.calificado.v1 se suman las estrellas y 1 a la cantidad.
import { Injectable, Logger } from '@nestjs/common';
import type { Sobre } from '@delivery/shared';
import { PrismaService } from '../prisma/prisma.service';

export interface PedidoCalificado {
  pedido_id: string;
  comercio_id: string;
  repartidor_id: string;
  estrellas_comercio: number;
  estrellas_repartidor: number;
  calificado_en: string;
}

export interface PromedioDto {
  comercio_id: string;
  promedio: number;
  cantidad: number;
}

/** Suma ÷ cantidad, redondeado a 1 decimal. */
export const promedio = (suma: number, cantidad: number) => Math.round((suma / cantidad) * 10) / 10;

@Injectable()
export class CalificacionesService {
  private readonly logger = new Logger(CalificacionesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * En UNA transacción: anota el pedido (si ya estaba, es un evento repetido y no se suma nada) y suma las
   * estrellas con un solo INSERT … ON CONFLICT, que Postgres hace atómico aunque lleguen muchas a la vez.
   */
  async sumar(evento: Sobre<PedidoCalificado>): Promise<void> {
    const { pedido_id, comercio_id, estrellas_comercio } = evento.payload;
    const sumada = await this.prisma.$transaction(async (tx) => {
      const nueva = await tx.calificacionProcesada.createMany({ data: [{ pedidoId: pedido_id }], skipDuplicates: true });
      if (nueva.count === 0) return false;
      await tx.$executeRaw`
        INSERT INTO "calificaciones_comercio" ("comercio_id", "suma", "cantidad", "actualizado_en")
        VALUES (${comercio_id}::uuid, ${estrellas_comercio}, 1, now())
        ON CONFLICT ("comercio_id") DO UPDATE
          SET "suma" = "calificaciones_comercio"."suma" + EXCLUDED."suma",
              "cantidad" = "calificaciones_comercio"."cantidad" + 1,
              "actualizado_en" = now()`;
      return true;
    });
    if (sumada) this.logger.log(`Comercio ${comercio_id}: +${estrellas_comercio}★ (pedido ${pedido_id})`);
    else this.logger.log(`Pedido ${pedido_id}: su calificación ya estaba sumada (evento repetido)`);
  }

  async listar(): Promise<{ comercios: PromedioDto[] }> {
    const filas = await this.prisma.calificacionComercio.findMany({ orderBy: { comercioId: 'asc' } });
    return { comercios: filas.map((f) => ({ comercio_id: f.comercioId, promedio: promedio(f.suma, f.cantidad), cantidad: f.cantidad })) };
  }
}
