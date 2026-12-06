import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { crearApi, ErrorApi, login, SesionVencida, type Asignacion, type Punto, type Usuario } from './src/api';
import { INTERVALO_UBICACION_MS } from './src/config';
import { EmisorUbicacion } from './src/emisor';
import { avanzar } from './src/simulador';

interface Sesion {
  token: string;
  usuario: Usuario;
}

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  return (
    <View style={estilos.fondo}>
      <StatusBar style="light" />
      {sesion ? (
        <Panel
          sesion={sesion}
          alSalir={() => setSesion(null)}
          alVencer={() => {
            setSesion(null);
            setAviso('Tu sesión venció. Vuelve a entrar.');
          }}
        />
      ) : (
        <Login
          aviso={aviso}
          alEntrar={(s) => {
            setAviso(null);
            setSesion(s);
          }}
        />
      )}
    </View>
  );
}

function Login({ aviso, alEntrar }: { aviso: string | null; alEntrar: (s: Sesion) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar() {
    setEnviando(true);
    setError(null);
    try {
      const s = await login(email.trim(), password);
      if (s.usuario.rol !== 'REPARTIDOR') setError('Esta app es solo para repartidores.');
      else alEntrar(s);
    } catch (err) {
      if (err instanceof ErrorApi && err.status === 401) setError('Email o contraseña incorrectos.');
      else if (err instanceof ErrorApi && err.status === 429) setError('Demasiados intentos. Espera un minuto.');
      else setError('No se pudo conectar con el servidor.');
    } finally {
      setEnviando(false);
    }
  }

  const mensaje = error ?? aviso;
  return (
    <View style={estilos.login}>
      <Text style={estilos.titulo}>🛵 Repartidor</Text>
      <Text style={estilos.etiqueta}>Email</Text>
      <TextInput style={estilos.campo} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" accessibilityLabel="Email" />
      <Text style={estilos.etiqueta}>Contraseña</Text>
      <TextInput style={estilos.campo} value={password} onChangeText={setPassword} secureTextEntry accessibilityLabel="Contraseña" onSubmitEditing={entrar} />
      {mensaje && (
        <Text style={estilos.error} accessibilityRole="alert">
          {mensaje}
        </Text>
      )}
      <Boton texto="Entrar" alTocar={entrar} deshabilitado={enviando} />
    </View>
  );
}

/** Punto de partida de la moto simulada: unos 1 km al norte del Obelisco (Buenos Aires). */
const INICIO_SIMULADO: Punto = { lat: -34.595, lng: -58.3816 };
const PASO_SIMULADO_M = 150;

function Panel({ sesion, alSalir, alVencer }: { sesion: Sesion; alSalir: () => void; alVencer: () => void }) {
  const api = useMemo(() => crearApi(sesion.token), [sesion.token]);
  const [conectado, setConectado] = useState(false);
  const [simulado, setSimulado] = useState(false);
  const [ultima, setUltima] = useState<{ punto: Punto; hora: Date } | null>(null);
  const [asignacion, setAsignacion] = useState<Asignacion | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Refs: el emisor corre fuera de React y necesita leer siempre el valor más nuevo.
  const asignacionRef = useRef<Asignacion | null>(null);
  const posicionSimulada = useRef<Punto>(INICIO_SIMULADO);
  const llegoAlRetiro = useRef(false);
  const alVencerRef = useRef(alVencer);
  alVencerRef.current = alVencer;

  const manejarError = useCallback((err: unknown) => {
    if (err instanceof SesionVencida) return alVencerRef.current();
    setError(err instanceof Error ? err.message : 'Algo salió mal');
  }, []);

  // ¿Qué pedido tengo? Se pregunta cada 5 s (el pedido lo asigna despacho, no la app).
  useEffect(() => {
    let activo = true;
    let timer: ReturnType<typeof setTimeout>;
    async function consultar() {
      try {
        const pedido = await api.miAsignacion();
        if (!activo) return;
        if (pedido?.pedido_id !== asignacionRef.current?.pedido_id) llegoAlRetiro.current = false;
        asignacionRef.current = pedido;
        setAsignacion(pedido);
      } catch (err) {
        if (activo) manejarError(err);
      }
      if (activo) timer = setTimeout(consultar, INTERVALO_UBICACION_MS);
    }
    void consultar();
    return () => {
      activo = false;
      clearTimeout(timer);
    };
  }, [api, manejarError]);

  // Mientras está "conectado", manda su posición cada 5 s.
  useEffect(() => {
    if (!conectado) return;
    const obtenerPosicion = simulado ? async () => moverSimulado() : leerGps;
    const emisor = new EmisorUbicacion({
      obtenerPosicion,
      enviar: api.informarUbicacion,
      intervaloMs: INTERVALO_UBICACION_MS,
      alEnviar: (punto) => {
        setUltima({ punto, hora: new Date() });
        setError(null);
      },
      alError: (err) => setError(err.message),
      alVencer: () => alVencerRef.current(),
    });
    emisor.iniciar();
    return () => emisor.detener();
  }, [conectado, simulado, api]);

  /** La moto simulada va primero al retiro (si el comercio lo cargó) y después a la entrega. */
  function moverSimulado(): Punto {
    const pedido = asignacionRef.current;
    if (pedido) {
      const destino = pedido.retiro && !llegoAlRetiro.current ? pedido.retiro : pedido.entrega;
      posicionSimulada.current = avanzar(posicionSimulada.current, destino, PASO_SIMULADO_M);
      const p = posicionSimulada.current;
      if (pedido.retiro && p.lat === pedido.retiro.lat && p.lng === pedido.retiro.lng) llegoAlRetiro.current = true;
    }
    return posicionSimulada.current;
  }

  async function cambiarConexion(valor: boolean) {
    setError(null);
    if (valor && !simulado) {
      const permiso = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (!permiso?.granted) {
        setError('Sin permiso de ubicación. Actívalo en el celular, o usa la ubicación simulada para probar.');
        return;
      }
    }
    setConectado(valor);
  }

  async function entregado() {
    if (!asignacion) return;
    try {
      await api.marcarEntregado(asignacion.pedido_id);
      asignacionRef.current = null;
      setAsignacion(null);
    } catch (err) {
      manejarError(err);
    }
  }

  return (
    <ScrollView contentContainerStyle={estilos.panel}>
      <View style={estilos.cabecera}>
        <Text style={estilos.nombre}>{sesion.usuario.nombre}</Text>
        <Boton texto="Salir" alTocar={alSalir} secundario />
      </View>

      <View style={estilos.tarjeta}>
        <View style={estilos.fila}>
          <Text style={estilos.subtitulo}>{conectado ? '🟢 Conectado' : '⚪ Desconectado'}</Text>
          <Switch value={conectado} onValueChange={(v) => void cambiarConexion(v)} accessibilityLabel="Conectado" />
        </View>
        <View style={estilos.fila}>
          <Text style={estilos.texto}>Ubicación simulada (para probar sin GPS)</Text>
          <Switch value={simulado} onValueChange={setSimulado} accessibilityLabel="Ubicación simulada" />
        </View>
        <Text style={estilos.detalle}>
          {ultima
            ? `Última posición enviada: ${ultima.punto.lat.toFixed(5)}, ${ultima.punto.lng.toFixed(5)} · ${ultima.hora.toLocaleTimeString()}`
            : 'Todavía no se envió ninguna posición.'}
        </Text>
        {error && (
          <Text style={estilos.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
      </View>

      <View style={estilos.tarjeta}>
        <Text style={estilos.subtitulo}>Pedido asignado</Text>
        {asignacion ? (
          <>
            <Text style={estilos.texto}>📦 Pedido {asignacion.pedido_id.slice(0, 8)}</Text>
            <Text style={estilos.texto}>
              Retiro: {asignacion.retiro ? `${asignacion.retiro.lat.toFixed(5)}, ${asignacion.retiro.lng.toFixed(5)}` : 'el comercio no cargó su ubicación'}
            </Text>
            <Text style={estilos.texto}>Entrega: {asignacion.entrega.calle}</Text>
            <Boton texto="Marcar entregado" alTocar={entregado} />
          </>
        ) : (
          <Text style={estilos.detalle}>Sin pedido asignado. Mantente conectado para recibir uno.</Text>
        )}
      </View>
    </ScrollView>
  );
}

async function leerGps(): Promise<Punto> {
  const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: coords.latitude, lng: coords.longitude };
}

function Boton({ texto, alTocar, deshabilitado, secundario }: { texto: string; alTocar: () => void; deshabilitado?: boolean; secundario?: boolean }) {
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      style={[estilos.boton, secundario && estilos.botonSecundario, deshabilitado && { opacity: 0.5 }]}
    >
      <Text style={estilos.botonTexto}>{texto}</Text>
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: '#0f172a' },
  login: { flex: 1, justifyContent: 'center', padding: 24, gap: 8, maxWidth: 420, width: '100%', alignSelf: 'center' },
  titulo: { color: 'white', fontSize: 28, fontWeight: '700', marginBottom: 16 },
  etiqueta: { color: '#cbd5e1', fontSize: 14 },
  campo: { backgroundColor: 'white', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  error: { color: '#fecaca', backgroundColor: '#7f1d1d', padding: 10, borderRadius: 8, marginTop: 8 },
  panel: { padding: 16, gap: 16, maxWidth: 520, width: '100%', alignSelf: 'center' },
  cabecera: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  nombre: { color: 'white', fontSize: 22, fontWeight: '700' },
  tarjeta: { backgroundColor: '#1e293b', borderRadius: 14, padding: 16, gap: 10 },
  fila: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  subtitulo: { color: 'white', fontSize: 18, fontWeight: '600' },
  texto: { color: '#e2e8f0', fontSize: 15, flexShrink: 1 },
  detalle: { color: '#94a3b8', fontSize: 13 },
  boton: { backgroundColor: '#ea580c', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', marginTop: 8 },
  botonSecundario: { backgroundColor: '#334155', marginTop: 0, paddingVertical: 8 },
  botonTexto: { color: 'white', fontWeight: '700', fontSize: 15 },
});
