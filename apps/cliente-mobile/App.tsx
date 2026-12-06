import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { crearApi, ErrorApi, login, SesionVencida, urlSeguimiento, type Usuario } from './src/api';
import { INTERVALO_ETA_MS } from './src/config';
import Mapa from './src/Mapa';
import { conPosicion } from './src/seguimiento-estado';
import { seguirPedido, type EstadoSeguimiento, type SeguimientoInicial } from './src/seguimiento-socket';

interface Sesion {
  token: string;
  usuario: Usuario;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [pedidoId, setPedidoId] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  function vencer() {
    setSesion(null);
    setPedidoId(null);
    setAviso('Tu sesión venció. Vuelve a entrar.');
  }

  return (
    <View style={estilos.fondo}>
      <StatusBar style="light" />
      {!sesion ? (
        <Login
          aviso={aviso}
          alEntrar={(s) => {
            setAviso(null);
            setSesion(s);
          }}
        />
      ) : !pedidoId ? (
        <ElegirPedido usuario={sesion.usuario} alElegir={setPedidoId} alSalir={() => setSesion(null)} />
      ) : (
        <Seguimiento sesion={sesion} pedidoId={pedidoId} alVolver={() => setPedidoId(null)} alVencer={vencer} />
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
      if (s.usuario.rol !== 'CLIENTE') setError('Esta app es para clientes.');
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
    <View style={estilos.centrado}>
      <Text style={estilos.titulo}>🍔 Mi pedido</Text>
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

function ElegirPedido({ usuario, alElegir, alSalir }: { usuario: Usuario; alElegir: (id: string) => void; alSalir: () => void }) {
  const [texto, setTexto] = useState('');
  const valido = UUID.test(texto.trim());
  return (
    <View style={estilos.centrado}>
      <View style={estilos.cabecera}>
        <Text style={estilos.nombre}>Hola, {usuario.nombre}</Text>
        <Boton texto="Salir" alTocar={alSalir} secundario />
      </View>
      <Text style={estilos.etiqueta}>Número de pedido</Text>
      <TextInput
        style={estilos.campo}
        value={texto}
        onChangeText={setTexto}
        autoCapitalize="none"
        placeholder="ej. 3f2b6c1e-..."
        accessibilityLabel="Número de pedido"
        onSubmitEditing={() => valido && alElegir(texto.trim())}
      />
      <Boton texto="Seguir mi pedido" alTocar={() => alElegir(texto.trim())} deshabilitado={!valido} />
    </View>
  );
}

const TEXTO_ESTADO: Record<SeguimientoInicial['estado'], string> = {
  BUSCANDO_REPARTIDOR: '🔎 Buscando repartidor',
  ASIGNADO: '🛵 Tu pedido está en camino',
  ENTREGADO: '✅ Entregado',
};

const TEXTO_CONEXION: Record<EstadoSeguimiento, string> = {
  conectando: 'Conectando…',
  siguiendo: '● En vivo',
  reconectando: 'Reconectando…',
  cerrado: 'Desconectado',
};

function Seguimiento({ sesion, pedidoId, alVolver, alVencer }: { sesion: Sesion; pedidoId: string; alVolver: () => void; alVencer: () => void }) {
  const api = useMemo(() => crearApi(sesion.token), [sesion.token]);
  const [foto, setFoto] = useState<SeguimientoInicial | null>(null);
  const [conexion, setConexion] = useState<EstadoSeguimiento>('conectando');
  const [error, setError] = useState<string | null>(null);

  // Posiciones en vivo por WebSocket: la moto se mueve apenas el repartidor informa.
  useEffect(() => {
    const s = seguirPedido({
      url: urlSeguimiento(),
      token: sesion.token,
      pedidoId,
      alSeguimiento: (f) => {
        setFoto(f);
        setError(null);
      },
      alPosicion: (p) => setFoto((f) => conPosicion(f, p)),
      alEstado: (estado, detalle) => {
        setConexion(estado);
        if (detalle === 'sesion_vencida') alVencer();
        if (detalle === 'no_encontrado') setError('No encontramos ese pedido entre los tuyos.');
      },
    });
    return s.cerrar;
  }, [pedidoId, sesion.token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Estado y ETA: se recalculan en el servidor, así que se piden cada 30 s (no hace falta más seguido).
  useEffect(() => {
    let activo = true;
    const timer = setInterval(async () => {
      try {
        const f = await api.seguimiento(pedidoId);
        if (activo) setFoto(f);
      } catch (err) {
        if (err instanceof SesionVencida) alVencer();
      }
    }, INTERVALO_ETA_MS);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [api, pedidoId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apenas se asigna el repartidor, se pide la foto completa para mostrar la ETA sin esperar 30 s.
  const asignadoSinEta = foto?.estado === 'ASIGNADO' && !foto.eta;
  useEffect(() => {
    if (!asignadoSinEta) return;
    let activo = true;
    api
      .seguimiento(pedidoId)
      .then((f) => activo && setFoto(f))
      .catch((err) => err instanceof SesionVencida && alVencer());
    return () => {
      activo = false;
    };
  }, [asignadoSinEta, api, pedidoId]); // eslint-disable-line react-hooks/exhaustive-deps

  const datosMapa = useMemo(() => (foto ? { repartidor: foto.repartidor, entrega: foto.entrega } : null), [foto]);

  return (
    <View style={estilos.seguimiento}>
      <View style={estilos.cabecera}>
        <Boton texto="← Volver" alTocar={alVolver} secundario />
        <Text style={[estilos.detalle, conexion === 'siguiendo' && { color: '#4ade80' }]}>{TEXTO_CONEXION[conexion]}</Text>
      </View>

      {error && (
        <Text style={estilos.error} accessibilityRole="alert">
          {error}
        </Text>
      )}

      {foto && (
        <View style={estilos.tarjeta}>
          <Text style={estilos.subtitulo}>{TEXTO_ESTADO[foto.estado]}</Text>
          <Text style={estilos.texto}>Entrega en {foto.entrega.calle}</Text>
          {foto.eta && foto.estado === 'ASIGNADO' && (
            <Text style={estilos.texto} accessibilityLabel="Tiempo estimado">
              Llega en ~{Math.max(1, Math.round(foto.eta.duracion_s / 60))} min · {(foto.eta.distancia_m / 1000).toFixed(1)} km
              {foto.eta.fuente === 'ESTIMADA' ? ' (estimado)' : ''}
            </Text>
          )}
        </View>
      )}

      <View style={estilos.mapa}>{datosMapa && <Mapa datos={datosMapa} />}</View>
    </View>
  );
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
});
