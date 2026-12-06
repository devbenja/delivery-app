// Tokens del sistema de diseño (docs/diseno.md). Idéntico en apps/repartidor-mobile/src/tema.ts.
// Las pantallas usan estos nombres, nunca colores o números sueltos.

export const color = {
  marca50: '#FFF4EE',
  marca100: '#FFE4D4',
  marca500: '#FF5A1F',
  marca600: '#E5460E',
  marca700: '#B9370A',

  tinta900: '#15171C',
  tinta700: '#3A3F49',
  tinta500: '#6B7280',
  tinta300: '#D3D6DC',
  tinta200: '#E6E8EC',
  tinta100: '#F2F3F5',
  fondo: '#F7F7F9',
  blanco: '#FFFFFF',

  exito50: '#EAF8EF',
  exito500: '#15A34A',
  aviso50: '#FFF8E8',
  aviso500: '#D97706',
  peligro50: '#FDEEEE',
  peligro500: '#DC2626',
  info50: '#EEF3FE',
  info500: '#2563EB',
} as const;

export const espacio = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

export const radio = { sm: 8, md: 12, lg: 16, xl: 24, full: 999 } as const;

export const sombra = {
  sm: { boxShadow: '0 1px 2px rgba(21,23,28,0.04), 0 1px 3px rgba(21,23,28,0.06)' },
  md: { boxShadow: '0 4px 12px rgba(21,23,28,0.08), 0 2px 4px rgba(21,23,28,0.04)' },
  lg: { boxShadow: '0 -4px 24px rgba(21,23,28,0.10)' },
} as const;

export const texto = {
  tituloXl: { fontSize: 28, fontWeight: '800', color: color.tinta900, letterSpacing: -0.5 },
  tituloLg: { fontSize: 22, fontWeight: '700', color: color.tinta900, letterSpacing: -0.3 },
  tituloMd: { fontSize: 17, fontWeight: '700', color: color.tinta900 },
  cuerpo: { fontSize: 15, color: color.tinta700 },
  pequeno: { fontSize: 13, fontWeight: '500', color: color.tinta500 },
  micro: { fontSize: 11, fontWeight: '700', color: color.tinta500, letterSpacing: 0.8, textTransform: 'uppercase' },
} as const;

/** Los montos en columnas: todos los dígitos del mismo ancho. */
export const numeros = { fontVariant: ['tabular-nums'] } as const;
