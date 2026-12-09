import { Injectable } from '@nestjs/common';
import { FotosService } from '../fotos/fotos.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ProductoEncontradoDto } from '../productos/productos.types';

/** Parecido mínimo (de 0 a 1) entre lo buscado y alguna parte del nombre o la descripción para que cuente. */
export const UMBRAL_PARECIDO = 0.4;
/** Cuánto vale, como mucho, una coincidencia en la descripción (en el nombre vale hasta 1). */
export const PESO_DESCRIPCION = 0.6;

interface Fila {
  id: string;
  comercio_id: string;
  nombre: string;
  descripcion: string | null;
  precio_centavos: number;
  moneda: string;
  stock: number;
  creado_en: Date;
  actualizado_en: Date;
  relevancia: number;
}

/** Para LIKE: que `%`, `_` y `\` se busquen como texto y no como comodines. */
const comoTextoLiteral = (texto: string) => texto.replace(/[\%_]/g, (c) => `\${c}`);

/**
 * La búsqueda en toda la plataforma (Fase 17, docs/adr/013-busqueda-de-productos.md): el índice del final del libro.
 * Todo el texto se compara "normalizado" (sin tildes y en minúsculas, la función `normalizar` de la migración), y los
 * índices GIN de trigramas responden sin leer la tabla entera.
 */
@Injectable()
export class BusquedaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fotos: FotosService,
  ) {}

  async buscar(texto: string, limite: number): Promise<ProductoEncontradoDto[]> {
    const filas = await this.prisma.$transaction(async (tx) => {
      // Lo buscado, normalizado igual que lo indexado. Va como valor (no como expresión) para que Postgres
      // pueda usar el índice con el patrón ya armado.
      const [{ q }] = await tx.$queryRaw<{ q: string }[]>`SELECT normalizar(${texto}) AS q`;
      const patron = `%${comoTextoLiteral(q)}%`;
      // El umbral del operador <% ("se parece a alguna parte de"), solo para esta transacción.
      await tx.$queryRaw`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(UMBRAL_PARECIDO)}, true)`;

      return tx.$queryRaw<Fila[]>`
        SELECT id, comercio_id, nombre, descripcion, precio_centavos, moneda, stock, creado_en, actualizado_en,
               round(GREATEST(word_similarity(${q}, normalizar(nombre)),
                              ${PESO_DESCRIPCION}::float8 * word_similarity(${q}, normalizar(coalesce(descripcion, ''))))::numeric,
                     3)::float8 AS relevancia
        FROM productos
        WHERE normalizar(nombre) LIKE ${patron}
           OR normalizar(coalesce(descripcion, '')) LIKE ${patron}
           OR ${q} <% normalizar(nombre)
           OR ${q} <% normalizar(coalesce(descripcion, ''))
        ORDER BY relevancia DESC, similarity(${q}, normalizar(nombre)) DESC, nombre ASC, id ASC
        LIMIT ${limite}`;
    });

    const fotos = await this.fotos.deProductos(filas.map((f) => f.id));
    return filas.map((f) => ({
      id: f.id,
      comercio_id: f.comercio_id,
      nombre: f.nombre,
      descripcion: f.descripcion,
      precio_centavos: f.precio_centavos,
      moneda: f.moneda,
      stock: f.stock,
      disponible: f.stock > 0,
      foto: fotos.get(f.id) ?? null,
      creado_en: f.creado_en.toISOString(),
      actualizado_en: f.actualizado_en.toISOString(),
      relevancia: f.relevancia,
    }));
  }
}
