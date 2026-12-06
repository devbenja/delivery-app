// Montos en córdobas (NIO), con el formato de Nicaragua: punto decimal y coma de miles.
// Los montos viajan en centavos, como dicen los contratos.
export const MONEDA = 'NIO';

const conSimbolo = new Intl.NumberFormat('es-NI', { style: 'currency', currency: MONEDA });

/** 1250 → "C$12.50"; 145050 → "C$1,450.50". */
export function formatearPrecio(centavos: number): string {
  return conSimbolo.format(centavos / 100);
}

/** 145050 → "1450.50": el valor inicial del campo para editar el precio. */
export function precioEditable(centavos: number): string {
  return (centavos / 100).toFixed(2);
}

/**
 * "13.75", "1,250.50", "C$ 12" → centavos. `undefined` si no es un precio válido (> 0, hasta 2 decimales).
 * Una coma seguida de 1 o 2 cifras al final ("13,75") se toma como decimal, por si alguien escribe así.
 */
export function parsearPrecio(texto: string): number | undefined {
  let limpio = texto.trim().replace(/^C?\$\s*/i, '');
  if (/^\d+,\d{1,2}$/.test(limpio)) limpio = limpio.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(limpio)) limpio = limpio.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return undefined;
  const centavos = Math.round(Number(limpio) * 100);
  return centavos >= 1 && centavos <= 100_000_000 ? centavos : undefined;
}
