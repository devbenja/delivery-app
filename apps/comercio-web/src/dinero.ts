const formato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1250 → "$ 12,50" (los montos viajan en centavos, como dicen los contratos). */
export function formatearPrecio(centavos: number): string {
  return `$ ${formato.format(centavos / 100)}`;
}

/** 1250 → "12,50": el valor inicial del campo para editar el precio. */
export function precioEditable(centavos: number): string {
  return formato.format(centavos / 100).replace(/\./g, '');
}

/** "13,75", "13.75" o "1.250,50" → centavos. `undefined` si no es un precio válido (> 0, hasta 2 decimales). */
export function parsearPrecio(texto: string): number | undefined {
  let limpio = texto.trim().replace(/^\$\s*/, '');
  if (limpio.includes(',')) limpio = limpio.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return undefined;
  const centavos = Math.round(Number(limpio) * 100);
  return centavos >= 1 && centavos <= 100_000_000 ? centavos : undefined;
}
