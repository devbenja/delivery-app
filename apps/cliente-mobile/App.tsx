import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Boton, estilos } from './src/ui';
import { crearApi, ErrorApi, login, SesionVencida, urlSeguimiento, type Comercio, type Usuario } from './src/api';
import { Inicio, Menu, PedidoEnCurso, useApi } from './src/Compra';
import { INTERVALO_ETA_MS } from './src/config';
import Mapa from './src/Mapa';
import { conPosicion } from './src/seguimiento-estado';
import { seguirPedido, type EstadoSeguimiento, type SeguimientoInicial } from './src/seguimiento-socket';

interface Sesion {
  token: string;
  usuario: Usuario;
}

/** Dónde está el cliente: el inicio, el menú de un comercio, un pedido mientras corre la saga, o el mapa. */
type Vista = { tipo: 'inicio' } | { tipo: 'menu'; comercio: Comercio } | { tipo: 'pedido'; pedidoId: string } | { tipo: 'seguimiento'; pedidoId: string };

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [vista, setVista] = useState<Vista>({ tipo: 'inicio' });
  const [aviso, setAviso] = useState<string | null>(null);

  function vencer() {
    setSesion(null);
    setVista({ tipo: 'inicio' });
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
      ) : (
        <Cliente sesion={sesion} vista={vista} irA={setVista} alSalir={() => setSesion(null)} alVencer={vencer} />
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

function Cliente({ sesion, vista, irA, alSalir, alVencer }: { sesion: Sesion; vista: Vista; irA: (v: Vista) => void; alSalir: () => void; alVencer: () => void }) {
  const api = useApi(sesion.token);
  const inicio = () => irA({ tipo: 'inicio' });
  switch (vista.tipo) {
    case 'inicio':
      return (
        <Inicio
          usuario={sesion.usuario}
          api={api}
          alElegirComercio={(comercio) => irA({ tipo: 'menu', comercio })}
          alSeguir={(pedidoId) => irA({ tipo: 'pedido', pedidoId })}
          alSalir={alSalir}
        />
      );
    case 'menu':
      return <Menu usuario={sesion.usuario} api={api} comercio={vista.comercio} alPedir={(pedidoId) => irA({ tipo: 'pedido', pedidoId })} alVolver={inicio} alVencer={alVencer} />;
    case 'pedido':
      return <PedidoEnCurso api={api} pedidoId={vista.pedidoId} alConfirmado={() => irA({ tipo: 'seguimiento', pedidoId: vista.pedidoId })} alVolver={inicio} alVencer={alVencer} />;
    case 'seguimiento':
      return <Seguimiento sesion={sesion} pedidoId={vista.pedidoId} alVolver={inicio} alVencer={alVencer} />;
  }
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

