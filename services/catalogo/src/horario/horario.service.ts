import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { abiertoEn, ordenada, Semana, semanaVacia, ZONA_HORARIA } from './horario';

export interface HorarioComercioDto {
  comercio_id: string;
  zona_horaria: typeof ZONA_HORARIA;
  configurado: boolean;
  abierto_ahora: boolean;
  semana: Semana;
  actualizado_en: string | null;
}

export interface ListaHorariosDto {
  zona_horaria: typeof ZONA_HORARIA;
  ahora: string;
  comercios: { comercio_id: string; abierto_ahora: boolean; semana: Semana }[];
}

type Lector = Pick<Prisma.TransactionClient, 'horario'>;

@Injectable()
export class HorarioService {
  constructor(private readonly prisma: PrismaService) {}

  async deComercio(comercioId: string): Promise<HorarioComercioDto> {
    const fila = await this.prisma.horario.findUnique({ where: { comercioId } });
    const semana = fila ? (fila.semana as unknown as Semana) : semanaVacia();
    return {
      comercio_id: comercioId,
      zona_horaria: ZONA_HORARIA,
      configurado: fila !== null,
      abierto_ahora: fila !== null && abiertoEn(semana, new Date()),
      semana,
      actualizado_en: fila?.actualizadoEn.toISOString() ?? null,
    };
  }

  /** Reemplaza la semana entera (ya validada). Se guarda ordenada: así se lee igual que se muestra. */
  async guardar(comercioId: string, semana: Semana): Promise<HorarioComercioDto> {
    const json = ordenada(semana) as unknown as Prisma.InputJsonValue;
    await this.prisma.horario.upsert({ where: { comercioId }, create: { comercioId, semana: json }, update: { semana: json } });
    return this.deComercio(comercioId);
  }

  /** Todos los comercios con horario. Son pocos cientos: se calculan todos de una vez. */
  async listar(): Promise<ListaHorariosDto> {
    const ahora = new Date();
    const filas = await this.prisma.horario.findMany({ orderBy: { comercioId: 'asc' } });
    return {
      zona_horaria: ZONA_HORARIA,
      ahora: ahora.toISOString(),
      comercios: filas.map((f) => {
        const semana = f.semana as unknown as Semana;
        return { comercio_id: f.comercioId, abierto_ahora: abiertoEn(semana, ahora), semana };
      }),
    };
  }

  /** ¿Estaba abierto en ese instante? Sin horario cargado, no. `db` permite leerlo dentro de una transacción. */
  async abiertoEn(comercioId: string, instante: Date, db: Lector = this.prisma): Promise<boolean> {
    const fila = await db.horario.findUnique({ where: { comercioId } });
    return fila !== null && abiertoEn(fila.semana as unknown as Semana, instante);
  }
}
