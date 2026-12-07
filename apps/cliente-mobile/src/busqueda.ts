// Fase 17: el buscador de la app del cliente. El backend (catálogo) devuelve los productos de todos los comercios
// ordenados por relevancia; acá se agrupan por comercio para mostrarlos, y se lleva al cliente al producto elegido.
import type { Comercio, ProductoEncontrado } from './api';

/** Desde cuántas letras se busca (contracts/api/catalogo.openapi.yaml v0.3.0, `q` minLength 2). */
export const MIN_BUSQUEDA = 2;
/** Hasta cuántas letras se manda (`q` maxLength 80). */
export const MAX_BUSQUEDA = 80;
/** Cuánto se espera a que el cliente deje de escribir antes de buscar: una búsqueda por palabra, no por tecla. */
export const ESPERA_BUSQUEDA_MS = 300;

export const textoABuscar = (texto: string) => texto.trim().slice(0, MAX_BUSQUEDA);
export const debeBuscar = (texto: string) => textoABuscar(texto).length >= MIN_BUSQUEDA;

export interface GrupoDeResultados {
  comercio: Comercio;
  productos: ProductoEncontrado[];
}

/**
 * Agrupa los resultados por comercio. Los grupos van en el orden del mejor resultado de cada uno (el backend ya
 * los manda de más a menos relevante), y adentro de cada grupo se respeta ese mismo orden.
 * Un producto de un comercio que no está en el directorio se deja afuera: no hay a quién pedírselo.
 */
export function agruparPorComercio(resultados: ProductoEncontrado[], comercios: Comercio[]): GrupoDeResultados[] {
  const porId = new Map(comercios.map((c) => [c.id, c]));
  const grupos = new Map<string, GrupoDeResultados>();
  for (const p of resultados) {
    const comercio = porId.get(p.comercio_id);
    if (!comercio) continue;
    const grupo = grupos.get(comercio.id) ?? { comercio, productos: [] };
    grupo.productos.push(p);
    grupos.set(comercio.id, grupo);
  }
  return [...grupos.values()];
}

/** El producto que el cliente eligió en la búsqueda va arriba del menú; el resto, en su orden de siempre. */
export function separarDestacado<P extends { id: string }>(menu: P[], destacadoId: string | undefined): { destacado: P | null; resto: P[] } {
  const destacado = destacadoId ? (menu.find((p) => p.id === destacadoId) ?? null) : null;
  return { destacado, resto: destacado ? menu.filter((p) => p !== destacado) : menu };
}
