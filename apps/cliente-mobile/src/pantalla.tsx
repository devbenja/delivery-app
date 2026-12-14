// Estructura de cada pantalla (docs/diseno.md). Idéntico en apps/repartidor-mobile/src/pantalla.tsx.
// Android dibuja la app de borde a borde: la hora y la batería quedan ENCIMA de ella, y los botones del sistema
// también. Por eso ninguna pantalla empieza en y = 0: todas reservan esos márgenes con las piezas de este archivo.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, espacio, radio, sombra, texto } from './tema';

export type NombreIcono = ComponentProps<typeof Ionicons>['name'];

/** Ícono decorativo: lo que significa lo dice siempre el texto o la etiqueta de quien lo usa. */
export function Icono({ nombre, tamano = 20, tinta = color.tinta900 }: { nombre: NombreIcono; tamano?: number; tinta?: string }) {
  return <Ionicons name={nombre} size={tamano} color={tinta} aria-hidden />;
}

/** Va una sola vez, alrededor de toda la app: mide los márgenes del sistema y hace lugar al teclado. */
export function Raiz({ children, fondo }: { children: ReactNode; fondo: string }) {
  return (
    <SafeAreaProvider>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: fondo }}>
        {children}
      </KeyboardAvoidingView>
    </SafeAreaProvider>
  );
}

export const useMargenes = useSafeAreaInsets;

/** El botón (o gesto) "atrás" de Android. Con `null` hace lo de siempre: salir de la app. */
export function useAtras(volver: (() => void) | null) {
  const ultimo = useRef(volver);
  ultimo.current = volver;
  const activo = volver !== null;
  useEffect(() => {
    if (Platform.OS !== 'android' || !activo) return;
    const s = BackHandler.addEventListener('hardwareBackPress', () => {
      ultimo.current?.();
      return true;
    });
    return () => s.remove();
  }, [activo]);
}

/** Botón redondo con un ícono. Mide 44: lo mínimo para acertarle con el pulgar. */
export function BotonIcono({ icono, etiqueta, alTocar, flotante, tinta }: { icono: NombreIcono; etiqueta: string; alTocar: () => void; flotante?: boolean; tinta?: string }) {
  return (
    <Pressable
      onPress={alTocar}
      accessibilityRole="button"
      aria-label={etiqueta}
      style={({ pressed }) => [p.icono, flotante ? [{ backgroundColor: color.blanco }, sombra.md] : { backgroundColor: color.tinta100 }, pressed && { opacity: 0.7 }]}
    >
      <Icono nombre={icono} tamano={22} tinta={tinta} />
    </Pressable>
  );
}

/**
 * Una pantalla: cabecera fija arriba (el contenido se desliza por debajo de ella, nunca por debajo de la hora),
 * contenido que se desliza y, si hace falta, un `pie` fijo con la acción principal.
 */
export function Pantalla({
  titulo,
  subtitulo,
  alVolver,
  etiquetaVolver = 'Volver',
  cabecera,
  derecha,
  pie,
  conPestanas,
  children,
}: {
  titulo?: string;
  subtitulo?: string;
  alVolver?: () => void;
  etiquetaVolver?: string;
  /** Reemplaza a título y subtítulo. */
  cabecera?: ReactNode;
  derecha?: ReactNode;
  pie?: ReactNode;
  /** La barra de pestañas va debajo y ya reserva el margen inferior. */
  conPestanas?: boolean;
  children: ReactNode;
}) {
  const margen = useMargenes();
  return (
    <View style={{ flex: 1, backgroundColor: color.fondo }}>
      <View style={[p.cabecera, { paddingTop: margen.top }]}>
        <View style={p.cabeceraFila}>
          {alVolver && <BotonIcono icono="arrow-back" etiqueta={etiquetaVolver} alTocar={alVolver} />}
          <View style={{ flex: 1 }}>
            {cabecera ?? (
              <>
                <Text style={texto.tituloLg} numberOfLines={1} accessibilityRole="header">
                  {titulo}
                </Text>
                {subtitulo && (
                  <Text style={texto.pequeno} numberOfLines={1}>
                    {subtitulo}
                  </Text>
                )}
              </>
            )}
          </View>
          {derecha}
        </View>
      </View>
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[p.contenido, { paddingBottom: espacio.xxl + (conPestanas || pie ? 0 : margen.bottom) }]}
      >
        {children}
      </ScrollView>
      {pie && <Pie>{pie}</Pie>}
    </View>
  );
}

/** Barra fija abajo con la acción principal, por encima de los botones del sistema. */
export function Pie({ children }: { children: ReactNode }) {
  const margen = useMargenes();
  return (
    <View style={[p.pie, { paddingBottom: Math.max(margen.bottom, espacio.xs) + espacio.md }]}>
      <View style={p.pieContenido}>{children}</View>
    </View>
  );
}

export interface Pestana<C extends string> {
  clave: C;
  texto: string;
  icono: NombreIcono;
  iconoActivo: NombreIcono;
  /** Un punto naranja: hay algo que mirar ahí. */
  punto?: boolean;
}

/** La navegación principal, al alcance del pulgar. Se esconde con el teclado abierto para no taparle el campo. */
export function BarraDePestanas<C extends string>({ pestanas, activa, alElegir }: { pestanas: Pestana<C>[]; activa: C; alElegir: (c: C) => void }) {
  const margen = useMargenes();
  const [teclado, setTeclado] = useState(false);
  useEffect(() => {
    const abre = Keyboard.addListener('keyboardDidShow', () => setTeclado(true));
    const cierra = Keyboard.addListener('keyboardDidHide', () => setTeclado(false));
    return () => {
      abre.remove();
      cierra.remove();
    };
  }, []);
  if (teclado) return null;
  return (
    <View style={[p.barra, { paddingBottom: margen.bottom }]} accessibilityRole="tablist">
      {pestanas.map((t) => {
        const elegida = t.clave === activa;
        return (
          <Pressable key={t.clave} onPress={() => alElegir(t.clave)} accessibilityRole="tab" accessibilityState={{ selected: elegida }} aria-label={t.texto} style={p.pestana}>
            <View style={[p.pestanaIcono, elegida && { backgroundColor: color.marca50 }]}>
              <Icono nombre={elegida ? t.iconoActivo : t.icono} tamano={22} tinta={elegida ? color.marca600 : color.tinta500} />
              {t.punto && <View style={p.puntoAviso} />}
            </View>
            <Text style={[p.pestanaTexto, elegida && { color: color.marca700 }]} numberOfLines={1}>
              {t.texto}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Un círculo (o cuadrado suave) de color con un ícono adentro. */
export function IconoEnCirculo({ nombre, fondo = color.marca50, tinta = color.marca600, tamano = 44 }: { nombre: NombreIcono; fondo?: string; tinta?: string; tamano?: number }) {
  return (
    <View style={{ width: tamano, height: tamano, borderRadius: tamano / 2, backgroundColor: fondo, alignItems: 'center', justifyContent: 'center' }}>
      <Icono nombre={nombre} tamano={Math.round(tamano * 0.5)} tinta={tinta} />
    </View>
  );
}

/** Varias `Opcion` juntas, como en los ajustes del teléfono. */
export function Grupo({ titulo, children, estilo }: { titulo?: string; children: ReactNode; estilo?: StyleProp<ViewStyle> }) {
  return (
    <View style={{ gap: espacio.sm }}>
      {titulo && <Text style={[texto.micro, { paddingHorizontal: espacio.xs }]}>{titulo}</Text>}
      <View style={[p.grupo, estilo]}>{children}</View>
    </View>
  );
}

export function Opcion({
  icono,
  titulo,
  detalle,
  alTocar,
  control,
  peligro,
  primera,
}: {
  icono?: NombreIcono;
  titulo: string;
  detalle?: string;
  alTocar?: () => void;
  /** Lo que va a la derecha (un interruptor). Sin él, una opción que se toca muestra una flecha. */
  control?: ReactNode;
  peligro?: boolean;
  primera?: boolean;
}) {
  const tinta = peligro ? color.peligro500 : color.tinta900;
  const contenido = (
    <>
      {icono && <Icono nombre={icono} tamano={22} tinta={peligro ? color.peligro500 : color.tinta700} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[texto.cuerpo, { color: tinta, fontWeight: '600' }]}>{titulo}</Text>
        {detalle && <Text style={texto.pequeno}>{detalle}</Text>}
      </View>
      {control ?? (alTocar && !peligro && <Icono nombre="chevron-forward" tamano={18} tinta={color.tinta500} />)}
    </>
  );
  const linea = !primera && { borderTopWidth: 1, borderTopColor: color.tinta200 };
  if (!alTocar) return <View style={[p.opcion, linea]}>{contenido}</View>;
  return (
    <Pressable onPress={alTocar} accessibilityRole="button" aria-label={titulo} style={({ pressed }) => [p.opcion, linea, pressed && { backgroundColor: color.tinta100 }]}>
      {contenido}
    </Pressable>
  );
}

const ANCHO = 560;

const p = StyleSheet.create({
  icono: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  cabecera: { backgroundColor: color.blanco, borderBottomWidth: 1, borderBottomColor: color.tinta200, zIndex: 1 },
  cabeceraFila: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, minHeight: 60, paddingHorizontal: espacio.lg, paddingVertical: espacio.sm, maxWidth: ANCHO, width: '100%', alignSelf: 'center' },
  contenido: { padding: espacio.lg, gap: espacio.lg, maxWidth: ANCHO, width: '100%', alignSelf: 'center' },
  pie: { backgroundColor: color.blanco, borderTopLeftRadius: radio.xl, borderTopRightRadius: radio.xl, paddingHorizontal: espacio.lg, paddingTop: espacio.lg, ...sombra.lg },
  pieContenido: { maxWidth: ANCHO - espacio.xxxl, width: '100%', alignSelf: 'center', gap: espacio.sm },
  barra: { flexDirection: 'row', backgroundColor: color.blanco, borderTopWidth: 1, borderTopColor: color.tinta200 },
  pestana: { flex: 1, alignItems: 'center', gap: 2, paddingTop: espacio.sm, paddingBottom: espacio.sm },
  pestanaIcono: { width: 56, height: 30, borderRadius: radio.full, alignItems: 'center', justifyContent: 'center' },
  pestanaTexto: { fontSize: 12, fontWeight: '700', color: color.tinta500 },
  puntoAviso: { position: 'absolute', top: 3, right: 14, width: 9, height: 9, borderRadius: 5, backgroundColor: color.marca500, borderWidth: 1.5, borderColor: color.blanco },
  grupo: { backgroundColor: color.blanco, borderRadius: radio.lg, borderWidth: 1, borderColor: color.tinta200, overflow: 'hidden' },
  opcion: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, paddingHorizontal: espacio.lg, paddingVertical: 14, minHeight: 56 },
});
