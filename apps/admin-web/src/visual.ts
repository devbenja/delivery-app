// Avatares sin fotos: un fondo suave que siempre es el mismo para el mismo nombre, con las iniciales.
export const TONOS = ['#FFE4D4', '#FDEBC8', '#DDF3E4', '#DCEBFB', '#EDE3FB', '#FBE0EA'] as const;

/** El mismo texto siempre da el mismo tono (un hash simple del texto). */
export function tonoDe(texto: string): (typeof TONOS)[number] {
  let h = 0;
  for (const c of texto) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return TONOS[h % TONOS.length];
}

export function iniciales(nombre: string): string {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return '?';
  return palabras
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

/** "hace 3 min", "hace 2 h", o la fecha si es de otro día. En hora de Managua. */
export function haceCuanto(iso: string, ahora = Date.now()): string {
  const seg = Math.max(0, Math.round((ahora - Date.parse(iso)) / 1000));
  if (seg < 60) return 'hace un momento';
  if (seg < 3600) return `hace ${Math.floor(seg / 60)} min`;
  if (seg < 86_400) return `hace ${Math.floor(seg / 3600)} h`;
  return new Date(iso).toLocaleString('es-NI', { timeZone: 'America/Managua', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Un id largo, corto para mostrar: los primeros 8 caracteres. */
export const idCorto = (id: string) => id.slice(0, 8);
