// Fase 18 (docs/adr/014-fotos.md): las fotos del panel. El navegador achica la foto (grande y miniatura) y la sube
// DIRECTO al almacenamiento con el pase de catálogo (URLs prefirmadas): el archivo nunca pasa por el gateway.
import type { Api, PaseDeSubida } from './api';

/** Lo que el comercio puede elegir. */
export const TIPOS_ACEPTADOS = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_ORIGINAL = 10 * 1024 * 1024;
/** Lo que acepta catálogo para cada versión (contracts/api/catalogo.openapi.yaml v0.4.0). */
export const LIMITES = { grande: 1_500_000, miniatura: 150_000 } as const;
/** El lado mayor de cada versión, en píxeles. */
export const LADOS = { grande: 1200, miniatura: 320 } as const;
const CALIDADES = [0.82, 0.7, 0.55, 0.4];

export type TipoFoto = 'image/webp' | 'image/jpeg';

/** Dibuja la imagen achicada (lado mayor = `maximo`) y la codifica. Inyectable para probar sin un navegador. */
export type Codificar = (archivo: File, maximo: number, tipo: TipoFoto, calidad: number) => Promise<Blob>;

/** null si el archivo sirve; si no, el mensaje para el comercio. */
export function validarArchivo(archivo: File): string | null {
  if (!TIPOS_ACEPTADOS.includes(archivo.type)) return 'Elige una foto JPG, PNG o WebP.';
  if (archivo.size > MAX_ORIGINAL) return 'La foto pesa más de 10 MB. Elige una más liviana.';
  return null;
}

/** Achica para que el lado mayor sea `maximo`, sin deformar. Una foto chica no se agranda. */
export function medidas(ancho: number, alto: number, maximo: number): { ancho: number; alto: number } {
  const escala = Math.min(1, maximo / Math.max(ancho, alto));
  return { ancho: Math.round(ancho * escala), alto: Math.round(alto * escala) };
}

/** Con un <canvas>: el navegador decodifica la foto (también corrige la rotación del celular) y la vuelve a codificar. */
export const codificarEnNavegador: Codificar = async (archivo, maximo, tipo, calidad) => {
  const imagen = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const { ancho, alto } = medidas(imagen.width, imagen.height, maximo);
  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;
  const ctx = lienzo.getContext('2d');
  if (!ctx) throw new Error('Este navegador no puede preparar la foto.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(imagen, 0, 0, ancho, alto);
  imagen.close();
  return new Promise((resolver, rechazar) => lienzo.toBlob((b) => (b ? resolver(b) : rechazar(new Error('No se pudo preparar la foto.'))), tipo, calidad));
};

async function version(archivo: File, maximo: number, tipo: TipoFoto, limite: number, codificar: Codificar): Promise<Blob> {
  for (const calidad of CALIDADES) {
    const b = await codificar(archivo, maximo, tipo, calidad);
    if (b.size <= limite) return b;
  }
  throw new Error('La foto quedó demasiado pesada aun achicada. Prueba con otra.');
}

/** Las dos versiones, en WebP (o en JPEG si el navegador no sabe hacer WebP: `toBlob` devuelve PNG en ese caso). */
export async function prepararFoto(archivo: File, codificar: Codificar = codificarEnNavegador): Promise<{ tipo: TipoFoto; grande: Blob; miniatura: Blob }> {
  let tipo: TipoFoto = 'image/webp';
  let grande = await version(archivo, LADOS.grande, tipo, LIMITES.grande, codificar);
  if (grande.type !== 'image/webp') {
    tipo = 'image/jpeg';
    grande = await version(archivo, LADOS.grande, tipo, LIMITES.grande, codificar);
  }
  const miniatura = await version(archivo, LADOS.miniatura, tipo, LIMITES.miniatura, codificar);
  return { tipo, grande, miniatura };
}

/** PUT directo al almacenamiento: el archivo y las cabeceras del pase. Sin el token del comercio (no lo necesita, ni debe verlo). */
async function subirA(destino: PaseDeSubida['grande'], archivo: Blob) {
  const res = await fetch(destino.url, { method: 'PUT', headers: destino.cabeceras, body: archivo });
  if (!res.ok) throw new Error('No se pudo subir la foto. Intenta de nuevo.');
}

/** El recorrido completo: validar → achicar → pedir el pase → subir las dos → confirmar. */
export async function subirFoto(api: Api, de: { producto: string } | { comercio: true }, archivo: File, codificar: Codificar = codificarEnNavegador): Promise<void> {
  const error = validarArchivo(archivo);
  if (error) throw new Error(error);
  const { tipo, grande, miniatura } = await prepararFoto(archivo, codificar);
  const pedido = { tipo, bytes_grande: grande.size, bytes_miniatura: miniatura.size };
  const pase = 'producto' in de ? await api.pedirSubidaFotoProducto(de.producto, pedido) : await api.pedirSubidaFotoComercio(pedido);
  await subirA(pase.grande, grande);
  await subirA(pase.miniatura, miniatura);
  if ('producto' in de) await api.confirmarFotoProducto(de.producto, pase.subida_id);
  else await api.confirmarFotoComercio(pase.subida_id);
}
