// Cómo se "ve" un producto o un comercio mientras no haya fotos (docs/diseno.md): un emoji según el
// nombre sobre un fondo de color suave que siempre es el mismo para el mismo nombre.
import type { Producto } from './api';

/** Palabras del nombre → emoji. La primera que coincide gana, así que van de lo más específico a lo más general. */
const ICONOS: [string[], string][] = [
  [['pizza', 'pizzeria'], '🍕'],
  [['hamburguesa', 'burger'], '🍔'],
  [['nacatamal', 'tamal'], '🫔'],
  [['vigoron', 'ensalada'], '🥗'],
  [['empanada'], '🥟'],
  [['taco', 'burrito', 'quesadilla'], '🌮'],
  [['quesillo', 'queso'], '🧀'],
  [['tiste', 'pinolillo', 'cacao', 'fresco', 'refresco', 'jugo', 'limonada', 'cebada'], '🥤'],
  [['cafe'], '☕'],
  [['cerveza', 'tona', 'victoria'], '🍺'],
  [['tres leches', 'pastel', 'postre', 'torta', 'cajeta'], '🍰'],
  [['helado', 'sorbete'], '🍦'],
  [['gallo pinto', 'arroz'], '🍚'],
  [['sopa', 'caldo', 'indio viejo'], '🍲'],
  [['pollo', 'alitas'], '🍗'],
  [['carne', 'res', 'churrasco', 'asado', 'fritanga'], '🥩'],
  [['pescado', 'mojarra', 'camaron', 'ceviche'], '🐟'],
  [['papas', 'tajadas', 'maduro', 'platano'], '🍟'],
  [['sandwich', 'emparedado'], '🥪'],
  [['pan', 'rosquilla', 'reposteria'], '🥖'],
  [['fruta', 'mango', 'sandia'], '🍉'],
];

const normalizar = (texto: string) =>
  texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export function iconoProducto(nombre: string): string {
  const texto = ` ${normalizar(nombre)} `;
  for (const [palabras, icono] of ICONOS) {
    if (palabras.some((p) => texto.includes(` ${p} `) || texto.includes(` ${p}s `) || texto.includes(` ${p}es `))) return icono;
  }
  return '🍽️';
}

/** Fondos suaves para fichas y avatares (todos con buen contraste para el texto `tinta-900`). */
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

/** Desde cuántas unidades se avisa que queda poco. */
export const POCO_STOCK = 5;

export function resumenMenu(productos: Producto[]) {
  return {
    productos: productos.length,
    agotados: productos.filter((p) => p.stock === 0).length,
    unidades: productos.reduce((s, p) => s + p.stock, 0),
    pocoStock: productos.filter((p) => p.stock > 0 && p.stock <= POCO_STOCK).length,
  };
}
