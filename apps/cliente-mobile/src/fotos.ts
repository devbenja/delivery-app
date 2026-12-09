// Fase 18 (docs/adr/014-fotos.md): las fotos que suben los comercios. Si no hay foto, o no carga, se muestra el ícono.

/** Una foto en sus dos versiones (catálogo v0.4.0). Las URLs son públicas y no cambian nunca. */
export interface Foto {
  url: string;
  miniatura_url: string;
}

/** Hasta este tamaño en pantalla alcanza la miniatura (320 px, también en pantallas de alta densidad). */
const MAX_MINIATURA = 160;

/** La URL a pedir para mostrarla a `tamano` px: la miniatura en listas, la grande en portadas. null = ícono. */
export function fuenteDeFoto(foto: Foto | null | undefined, tamano: number): string | null {
  if (!foto) return null;
  return tamano <= MAX_MINIATURA ? foto.miniatura_url : foto.url;
}

/** GET /comercios/fotos → la foto de cada comercio. */
export const porComercio = (lista: { comercio_id: string; foto: Foto }[]) => new Map(lista.map((c) => [c.comercio_id, c.foto]));
