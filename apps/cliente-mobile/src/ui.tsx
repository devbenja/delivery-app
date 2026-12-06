// Piezas visuales compartidas por todas las pantallas.
import { Pressable, StyleSheet, Text } from 'react-native';

/** `etiqueta` es lo que lee un lector de pantalla cuando el texto solo no alcanza (por ejemplo "+"). */
export function Boton({ texto, alTocar, deshabilitado, secundario, etiqueta }: { texto: string; alTocar: () => void; deshabilitado?: boolean; secundario?: boolean; etiqueta?: string }) {
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      aria-label={etiqueta}
      style={[estilos.boton, secundario && estilos.botonSecundario, deshabilitado && { opacity: 0.5 }]}
    >
      <Text style={estilos.botonTexto}>{texto}</Text>
    </Pressable>
  );
}

export const estilos = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: '#0f172a' },
  centrado: { flex: 1, justifyContent: 'center', padding: 24, gap: 8, maxWidth: 420, width: '100%', alignSelf: 'center' },
  titulo: { color: 'white', fontSize: 28, fontWeight: '700', marginBottom: 16 },
  etiqueta: { color: '#cbd5e1', fontSize: 14 },
  campo: { backgroundColor: 'white', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  error: { color: '#fecaca', backgroundColor: '#7f1d1d', padding: 10, borderRadius: 8, marginTop: 8 },
  seguimiento: { flex: 1, padding: 16, gap: 12, maxWidth: 720, width: '100%', alignSelf: 'center' },
  cabecera: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  nombre: { color: 'white', fontSize: 22, fontWeight: '700' },
  tarjeta: { backgroundColor: '#1e293b', borderRadius: 14, padding: 16, gap: 6 },
  subtitulo: { color: 'white', fontSize: 18, fontWeight: '600' },
  texto: { color: '#e2e8f0', fontSize: 15 },
  detalle: { color: '#94a3b8', fontSize: 13 },
  mapa: { flex: 1, minHeight: 320, borderRadius: 14, overflow: 'hidden', backgroundColor: '#1e293b' },
  boton: { backgroundColor: '#ea580c', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', marginTop: 8 },
  botonSecundario: { backgroundColor: '#334155', marginTop: 0, paddingVertical: 8 },
  botonTexto: { color: 'white', fontWeight: '700', fontSize: 15 },
  pantalla: { flex: 1, padding: 16, gap: 10, maxWidth: 560, width: '100%', alignSelf: 'center' },
  fila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chip: { backgroundColor: '#334155', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12 },
  chipActivo: { backgroundColor: '#ea580c' },
  aviso: { color: '#fde68a', backgroundColor: '#78350f', padding: 10, borderRadius: 8 },
  exito: { color: '#bbf7d0', fontSize: 15 },
});
