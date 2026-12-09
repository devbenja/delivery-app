// Piezas visuales compartidas por todas las pantallas (docs/diseno.md).
import { useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View, type ImageStyle, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { fuenteDeFoto, type Foto } from './fotos';
import { color, espacio, radio, sombra, texto } from './tema';
import { iconoProducto, tonoDe } from './visual';

type Variante = 'principal' | 'secundario' | 'peligro' | 'fantasma';

/** `etiqueta` es lo que lee un lector de pantalla cuando el texto solo no alcanza (por ejemplo "+"). */
export function Boton({
  texto: contenido,
  alTocar,
  deshabilitado,
  variante = 'principal',
  etiqueta,
  chico,
  estilo,
}: {
  texto: string;
  alTocar: () => void;
  deshabilitado?: boolean;
  variante?: Variante;
  etiqueta?: string;
  chico?: boolean;
  estilo?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!deshabilitado }}
      aria-label={etiqueta}
      style={({ pressed }) => [
        e.boton,
        chico && e.botonChico,
        e[variante],
        pressed && !deshabilitado && (variante === 'principal' ? { backgroundColor: color.marca600 } : { opacity: 0.75 }),
        deshabilitado && { opacity: 0.45 },
        estilo,
      ]}
    >
      <Text style={[e.botonTexto, chico && { fontSize: 14 }, { color: variante === 'principal' || variante === 'peligro' ? color.blanco : color.tinta900 }]}>
        {contenido}
      </Text>
    </Pressable>
  );
}

/** Botón redondo con un solo símbolo (volver, +, −). Siempre lleva etiqueta para el lector de pantalla. */
export function BotonRedondo({
  simbolo,
  etiqueta,
  alTocar,
  deshabilitado,
  claro,
  tamano = 36,
}: {
  simbolo: string;
  etiqueta: string;
  alTocar: () => void;
  deshabilitado?: boolean;
  claro?: boolean;
  tamano?: number;
}) {
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!deshabilitado }}
      aria-label={etiqueta}
      style={({ pressed }) => [
        e.redondo,
        { width: tamano, height: tamano },
        claro ? [{ backgroundColor: color.blanco }, sombra.md] : { backgroundColor: color.tinta100 },
        pressed && { opacity: 0.7 },
        deshabilitado && { opacity: 0.35 },
      ]}
    >
      <Text style={{ fontSize: tamano * 0.5, fontWeight: '700', color: color.tinta900, lineHeight: tamano * 0.6 }}>{simbolo}</Text>
    </Pressable>
  );
}

export function Tarjeta({ children, estilo }: { children: ReactNode; estilo?: StyleProp<ViewStyle> }) {
  return <View style={[e.tarjeta, estilo]}>{children}</View>;
}

const TONOS_INSIGNIA = {
  marca: [color.marca50, color.marca700],
  exito: [color.exito50, color.exito500],
  aviso: [color.aviso50, color.aviso500],
  peligro: [color.peligro50, color.peligro500],
  info: [color.info50, color.info500],
  neutro: [color.tinta100, color.tinta500],
} as const;

/** Píldora de estado: siempre con texto, nunca solo color. */
export function Insignia({ texto: contenido, tono = 'neutro', punto }: { texto: string; tono?: keyof typeof TONOS_INSIGNIA; punto?: boolean }) {
  const [fondo, tinta] = TONOS_INSIGNIA[tono];
  return (
    <View style={[e.insignia, { backgroundColor: fondo }]}>
      {punto && <View style={[e.puntito, { backgroundColor: tinta }]} />}
      <Text style={[e.insigniaTexto, { color: tinta }]}>{contenido}</Text>
    </View>
  );
}

/** El cuadrado de color con el emoji del producto (todavía no hay fotos). */
/**
 * (Fase 18) La foto, y si no hay o no carga (sin conexión, la bodega caída), el `respaldo`: el emoji de siempre.
 * Nunca queda un recuadro roto.
 */
export function ImagenConRespaldo({ uri, estilo, respaldo, descripcion }: { uri: string | null; estilo: StyleProp<ImageStyle>; respaldo: ReactNode; descripcion?: string }) {
  const [fallo, setFallo] = useState<string | null>(null);
  if (!uri || fallo === uri) return <>{respaldo}</>;
  return <Image source={{ uri }} style={estilo} resizeMode="cover" onError={() => setFallo(uri)} accessibilityLabel={descripcion} aria-hidden={!descripcion} />;
}

export function Ficha({ nombre, tamano = 56, icono, foto }: { nombre: string; tamano?: number; icono?: string; foto?: Foto | null }) {
  return (
    <View style={[e.ficha, { width: tamano, height: tamano, backgroundColor: tonoDe(nombre), borderRadius: tamano > 64 ? radio.lg : radio.md, overflow: 'hidden' }]} aria-hidden>
      <ImagenConRespaldo
        uri={fuenteDeFoto(foto, tamano)}
        estilo={{ width: tamano, height: tamano }}
        respaldo={<Text style={{ fontSize: tamano * 0.5 }}>{icono ?? iconoProducto(nombre)}</Text>}
      />
    </View>
  );
}

export function Campo({ etiqueta, ...props }: TextInputProps & { etiqueta?: string }) {
  return (
    <View style={{ gap: 6 }}>
      {etiqueta && <Text style={e.etiquetaCampo}>{etiqueta}</Text>}
      <TextInput placeholderTextColor={color.tinta500} {...props} style={[e.campo, props.style]} />
    </View>
  );
}

export function Mensaje({ texto: contenido, tono = 'peligro' }: { texto: string; tono?: 'peligro' | 'aviso' | 'exito' | 'info' }) {
  const [fondo, tinta] = TONOS_INSIGNIA[tono];
  return (
    <Text style={[e.mensaje, { backgroundColor: fondo, color: tinta }]} accessibilityRole="alert">
      {contenido}
    </Text>
  );
}

export const e = StyleSheet.create({
  boton: { borderRadius: radio.md, paddingVertical: 14, paddingHorizontal: espacio.xl, alignItems: 'center', justifyContent: 'center', minHeight: 50 },
  botonChico: { paddingVertical: 8, paddingHorizontal: espacio.md, minHeight: 36 },
  principal: { backgroundColor: color.marca500, ...sombra.sm },
  secundario: { backgroundColor: color.tinta100 },
  peligro: { backgroundColor: color.peligro500 },
  fantasma: { backgroundColor: 'transparent' },
  botonTexto: { fontWeight: '700', fontSize: 16 },
  redondo: { borderRadius: radio.full, alignItems: 'center', justifyContent: 'center' },
  tarjeta: { backgroundColor: color.blanco, borderRadius: radio.lg, padding: espacio.lg, gap: espacio.md, borderWidth: 1, borderColor: color.tinta200, ...sombra.sm },
  insignia: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: radio.full, paddingVertical: 4, paddingHorizontal: 10 },
  insigniaTexto: { fontSize: 12, fontWeight: '700' },
  puntito: { width: 6, height: 6, borderRadius: 3 },
  ficha: { alignItems: 'center', justifyContent: 'center' },
  etiquetaCampo: { ...texto.pequeno, fontWeight: '700', color: color.tinta700 },
  campo: {
    backgroundColor: color.blanco,
    borderWidth: 1,
    borderColor: color.tinta300,
    borderRadius: radio.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: color.tinta900,
  },
  mensaje: { borderRadius: radio.sm, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: '600', overflow: 'hidden' },
  pantalla: { padding: espacio.lg, paddingBottom: 120, gap: espacio.lg, maxWidth: 560, width: '100%', alignSelf: 'center' },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.md },
  entre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espacio.md },
});
