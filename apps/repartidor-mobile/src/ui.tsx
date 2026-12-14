// Piezas visuales de la app del repartidor (docs/diseno.md).
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icono, type NombreIcono } from './pantalla';
import { color, espacio, radio, sombra } from './tema';

export function Tarjeta({ children, estilo }: { children: ReactNode; estilo?: StyleProp<ViewStyle> }) {
  return <View style={[u.tarjeta, estilo]}>{children}</View>;
}

const VARIANTES = {
  principal: [color.marca500, color.blanco],
  exito: [color.exito500, color.blanco],
  secundario: [color.tinta100, color.tinta900],
  /** Sobre un fondo de color. */
  claro: [color.blanco, color.tinta900],
} as const;

export function Boton({
  texto: contenido,
  icono,
  alTocar,
  deshabilitado,
  variante = 'principal',
  estilo,
}: {
  texto: string;
  icono?: NombreIcono;
  alTocar: () => void;
  deshabilitado?: boolean;
  variante?: keyof typeof VARIANTES;
  estilo?: StyleProp<ViewStyle>;
}) {
  const [fondo, tinta] = VARIANTES[variante];
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!deshabilitado }}
      style={({ pressed }) => [u.boton, { backgroundColor: fondo }, variante !== 'secundario' && sombra.sm, pressed && { opacity: 0.85 }, deshabilitado && { opacity: 0.5 }, estilo]}
    >
      {icono && <Icono nombre={icono} tamano={22} tinta={tinta} />}
      <Text style={[u.botonTexto, { color: tinta }]} numberOfLines={1}>
        {contenido}
      </Text>
    </Pressable>
  );
}

export function Mensaje({ texto: contenido, tono = 'peligro' }: { texto: string; tono?: 'peligro' | 'aviso' }) {
  return (
    <Text style={[u.mensaje, tono === 'peligro' ? { backgroundColor: color.peligro50, color: color.peligro500 } : { backgroundColor: color.aviso50, color: color.tinta700 }]} accessibilityRole="alert">
      {contenido}
    </Text>
  );
}

const u = StyleSheet.create({
  tarjeta: { backgroundColor: color.blanco, borderRadius: radio.lg, padding: espacio.lg, gap: espacio.md, borderWidth: 1, borderColor: color.tinta200, ...sombra.sm },
  boton: { flexDirection: 'row', gap: espacio.sm, borderRadius: radio.md, paddingVertical: 14, paddingHorizontal: espacio.xl, alignItems: 'center', justifyContent: 'center', minHeight: 54 },
  botonTexto: { fontWeight: '700', fontSize: 16 },
  mensaje: { borderRadius: radio.sm, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: '600', overflow: 'hidden' },
});
