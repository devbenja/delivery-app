import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { crearApi, crearManejoDeSesion, ErrorApi, login, SesionVencida, urlSeguimiento, type ManejoDeSesion, type Pedido, type Sesion } from './src/api';
import { Inicio, Menu, PedidoEnCurso, useApi } from './src/Compra';
import { Avisos } from './src/Avisos';
import { CalificarPedido, DejarPropina } from './src/CalificarPantalla';
import { puedeCalificar, PLAZO_CALIFICAR_MS, textoPromedio } from './src/calificar';
import { Cuenta } from './src/Cuenta';
import { MisPedidos } from './src/MisPedidos';
import { atras, pestanaDe, type ClavePestana, type Vista } from './src/navegacion';
import { BarraDePestanas, BotonIcono, Icono, IconoEnCirculo, Raiz, useAtras, useMargenes, type NombreIcono, type Pestana } from './src/pantalla';
import { INTERVALO_ETA_MS } from './src/config';
import Mapa from './src/Mapa';
import { textoMotivo } from './src/pedido-flujo';
import { desactivarAvisos } from './src/push';
import { useAvisos } from './src/push-expo';
import { conPosicion, momentoDelPedido, type ClaveMomento } from './src/seguimiento-estado';
import { seguirPedido, type EstadoSeguimiento, type SeguimientoInicial } from './src/seguimiento-socket';
import { color, espacio, numeros, radio, sombra, texto } from './src/tema';
import { Boton, Campo, e, Insignia, Mensaje } from './src/ui';

const PESTANAS: Pestana<ClavePestana>[] = [
  { clave: 'inicio', texto: 'Inicio', icono: 'home-outline', iconoActivo: 'home' },
  { clave: 'mis-pedidos', texto: 'Mis pedidos', icono: 'receipt-outline', iconoActivo: 'receipt' },
  { clave: 'cuenta', texto: 'Cuenta', icono: 'person-outline', iconoActivo: 'person' },
];

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [vista, setVista] = useState<Vista>({ tipo: 'inicio' });
  const [aviso, setAviso] = useState<string | null>(null);
  // Uno por login: renueva la pulsera (access token) cuando vence, sin volver a dibujar la app.
  const manejo = useMemo(() => (sesion ? crearManejoDeSesion(sesion) : null), [sesion]);

  function salir(mensaje: string | null) {
    setSesion(null);
    setVista({ tipo: 'inicio' });
    setAviso(mensaje);
  }
  const vencer = () => salir('Tu sesión venció. Vuelve a entrar.');

  return (
    <Raiz fondo={sesion ? color.fondo : color.marca500}>
      <StatusBar style={sesion ? 'dark' : 'light'} />
      {!sesion || !manejo ? (
        <Login
          aviso={aviso}
          alEntrar={(s) => {
            setAviso(null);
            setSesion(s);
          }}
        />
      ) : (
        <Cliente
          sesion={sesion}
          manejo={manejo}
          vista={vista}
          irA={setVista}
          alSalir={() => {
            void manejo.cerrar();
            salir(null);
          }}
          alCerradas={() => salir('Cerraste la sesión en todos tus dispositivos.')}
          alVencer={vencer}
        />
      )}
    </Raiz>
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
  const margen = useMargenes();
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" bounces={false}>
      <View style={[l.hero, { paddingTop: margen.top + espacio.xl }]}>
        <Text style={l.emojis} aria-hidden>
          🍕 🫔 🥤 🍔
        </Text>
        <Text style={l.logo}>antojo</Text>
        <Text style={l.lema}>Lo que se te antoja, en la puerta de tu casa.</Text>
      </View>
      <View style={l.hoja}>
        <View style={[l.formulario, { paddingBottom: margen.bottom + espacio.xxxl }]}>
          <View style={{ gap: 4, marginBottom: espacio.sm }}>
            <Text style={texto.tituloLg}>Bienvenido 👋</Text>
            <Text style={texto.cuerpo}>Entra para pedir en Managua.</Text>
          </View>
          <Campo
            etiqueta="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="tu@correo.com"
            accessibilityLabel="Email"
          />
          <Campo etiqueta="Contraseña" value={password} onChangeText={setPassword} secureTextEntry accessibilityLabel="Contraseña" onSubmitEditing={entrar} />
          {mensaje && <Mensaje texto={mensaje} />}
          <Boton texto={enviando ? 'Entrando…' : 'Entrar'} alTocar={entrar} deshabilitado={enviando} estilo={{ marginTop: espacio.sm }} />
        </View>
      </View>
    </ScrollView>
  );
}

function Cliente({
  sesion,
  manejo,
  vista,
  irA,
  alSalir,
  alCerradas,
  alVencer,
}: {
  sesion: Sesion;
  manejo: ManejoDeSesion;
  vista: Vista;
  irA: (v: Vista) => void;
  alSalir: () => void;
  /** Se cerraron todas las sesiones, también esta. */
  alCerradas: () => void;
  alVencer: () => void;
}) {
  const api = useApi(manejo);
  // Avisos al celular (Fase 19): se activan al entrar; tocar uno abre el seguimiento de su pedido.
  const avisos = useAvisos(api, (pedidoId) => irA({ tipo: 'seguimiento', pedidoId }));
  const tokenDeEsteCelular = avisos?.estado === 'activos' ? avisos.token : null;
  // Al salir, este celular deja de recibir los avisos de esta cuenta (antes de cerrar: hace falta el token).
  const salir = () => void desactivarAvisos(api, tokenDeEsteCelular).finally(alSalir);
  const cerrarTodas = () =>
    desactivarAvisos(api, tokenDeEsteCelular)
      .then(() => api.cerrarTodasLasSesiones())
      .then(alCerradas)
      .catch((err) => err instanceof SesionVencida && alVencer());
  const anterior = atras(vista);
  const volver = () => irA(anterior ?? { tipo: 'inicio' });
  useAtras(anterior ? volver : null);

  function pantalla() {
    switch (vista.tipo) {
      case 'inicio':
        return (
          <Inicio
            usuario={sesion.usuario}
            api={api}
            alElegirComercio={(comercio, destacado) => irA({ tipo: 'menu', comercio, destacado })}
            alSeguir={(pedidoId) => irA({ tipo: 'pedido', pedidoId })}
            alCuenta={() => irA({ tipo: 'cuenta' })}
          />
        );
      case 'cuenta':
        return <Cuenta usuario={sesion.usuario} alAvisos={() => irA({ tipo: 'avisos' })} alSalir={salir} alCerrarTodas={cerrarTodas} />;
      case 'avisos':
        return <Avisos api={api} estado={avisos} alVolver={volver} alVencer={alVencer} />;
      case 'mis-pedidos':
        return (
          <MisPedidos
            api={api}
            alVer={(pedidoId) => irA({ tipo: 'pedido', pedidoId, desde: 'mis-pedidos' })}
            alRepetir={(pedido, comercio) => irA({ tipo: 'menu', comercio, repetir: pedido, desde: 'mis-pedidos' })}
            alInicio={() => irA({ tipo: 'inicio' })}
            alVencer={alVencer}
          />
        );
      case 'menu':
        return <Menu usuario={sesion.usuario} api={api} comercio={vista.comercio} repetir={vista.repetir} destacado={vista.destacado} alPedir={(pedidoId) => irA({ tipo: 'pedido', pedidoId })} alVolver={volver} alVencer={alVencer} />;
      case 'pedido':
        return <PedidoEnCurso api={api} pedidoId={vista.pedidoId} alConfirmado={() => irA({ tipo: 'seguimiento', pedidoId: vista.pedidoId, desde: vista.desde })} alVolver={volver} alVencer={alVencer} />;
      case 'seguimiento':
        return <Seguimiento manejo={manejo} pedidoId={vista.pedidoId} alVolver={volver} alVencer={alVencer} />;
    }
  }

  const pestana = pestanaDe(vista);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>{pantalla()}</View>
      {pestana && <BarraDePestanas pestanas={PESTANAS} activa={pestana} alElegir={(tipo) => irA({ tipo })} />}
    </View>
  );
}

/** Cada cuánto se mira el estado del pedido (la cocina) en el mapa: lo cambia el comercio a mano, no hace falta más seguido. */
const INTERVALO_PEDIDO_MS = 5_000;

const ASPECTO: Record<ClaveMomento, { icono: NombreIcono; fondo: string; tinta: string }> = {
  esperando_comercio: { icono: 'receipt', fondo: color.aviso50, tinta: color.aviso500 },
  cocinando: { icono: 'flame', fondo: color.aviso50, tinta: color.aviso500 },
  listo: { icono: 'bag-check', fondo: color.exito50, tinta: color.exito500 },
  en_camino: { icono: 'bicycle', fondo: color.marca50, tinta: color.marca600 },
  entregado: { icono: 'checkmark', fondo: color.exito50, tinta: color.exito500 },
  cancelado: { icono: 'close', fondo: color.peligro50, tinta: color.peligro500 },
};

const CONEXION: Record<EstadoSeguimiento, { texto: string; tono: 'exito' | 'aviso' | 'neutro' }> = {
  conectando: { texto: 'Conectando…', tono: 'neutro' },
  siguiendo: { texto: 'En vivo', tono: 'exito' },
  reconectando: { texto: 'Reconectando…', tono: 'aviso' },
  cerrado: { texto: 'Desconectado', tono: 'neutro' },
};

function Seguimiento({ manejo, pedidoId, alVolver, alVencer }: { manejo: ManejoDeSesion; pedidoId: string; alVolver: () => void; alVencer: () => void }) {
  const api = useMemo(() => crearApi(manejo), [manejo]);
  const margen = useMargenes();
  const [foto, setFoto] = useState<SeguimientoInicial | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [conexion, setConexion] = useState<EstadoSeguimiento>('conectando');
  const [error, setError] = useState<string | null>(null);

  // Posiciones en vivo por WebSocket: la moto se mueve apenas el repartidor informa.
  useEffect(() => {
    const s = seguirPedido({
      url: urlSeguimiento(),
      // Un token vigente en cada conexión: si el socket se corta a los 20 minutos, reconecta con uno renovado.
      token: () => manejo.tokenVigente(),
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
  }, [pedidoId, manejo]); // eslint-disable-line react-hooks/exhaustive-deps

  // El estado del pedido (acepta, cocina, listo) lo cambia el comercio en pedidos, no en despacho: se pregunta aparte.
  const terminado = pedido?.estado === 'ENTREGADO' || pedido?.estado === 'CANCELADO';
  useEffect(() => {
    if (terminado) return;
    let activo = true;
    const mirar = () =>
      api
        .pedido(pedidoId)
        .then((p) => activo && setPedido(p))
        .catch((err) => err instanceof SesionVencida && alVencer());
    mirar();
    const timer = setInterval(mirar, INTERVALO_PEDIDO_MS);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [api, pedidoId, terminado]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Apenas se asigna el repartidor (o sale con el pedido), se pide la foto completa para mostrar la ETA sin esperar 30 s.
  const asignadoSinEta = (foto?.estado === 'ASIGNADO' || foto?.estado === 'EN_CAMINO') && !foto.eta;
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
  const momento = foto ? momentoDelPedido(foto.estado, pedido?.estado ?? null) : null;
  const estado = momento ? { ...momento, ...ASPECTO[momento.clave] } : null;
  if (estado && momento?.clave === 'cancelado' && pedido) estado.detalle = textoMotivo(pedido.motivo_cancelacion);
  const minutos = foto?.eta && momento?.conEta ? Math.max(1, Math.round(foto.eta.duracion_s / 60)) : null;

  return (
    <View style={{ flex: 1 }}>
      <View style={StyleSheet.absoluteFill}>{datosMapa && <Mapa datos={datosMapa} />}</View>

      {/* Para que la hora y la batería se lean encima de las calles. */}
      <View style={[sg.velo, { height: margen.top }]} pointerEvents="none" />
      <View style={[sg.arriba, { top: margen.top + espacio.sm }]} pointerEvents="box-none">
        <BotonIcono icono="arrow-back" etiqueta="Volver" alTocar={alVolver} flotante />
        <View style={[sg.pildora, sombra.md]}>
          <Insignia texto={CONEXION[conexion].texto} tono={CONEXION[conexion].tono} punto />
        </View>
      </View>

      <View style={[sg.hoja, { paddingBottom: margen.bottom + espacio.xl }]}>
        <View style={sg.agarre} />
        {error && <Mensaje texto={error} />}
        {!foto && !error && <Text style={texto.pequeno}>Cargando el seguimiento…</Text>}
        {foto && estado && (
          <>
            <View style={e.fila}>
              <IconoEnCirculo nombre={estado.icono} fondo={estado.fondo} tinta={estado.tinta} tamano={52} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={texto.tituloMd}>{estado.titulo}</Text>
                <Text style={texto.pequeno}>{estado.detalle}</Text>
              </View>
              {minutos !== null && (
                <View style={sg.eta} accessibilityLabel="Tiempo estimado">
                  <Text style={[sg.etaNumero, numeros]}>{minutos}</Text>
                  <Text style={sg.etaUnidad}>min</Text>
                </View>
              )}
            </View>
            {foto.eta && momento?.conEta && (
              <Text style={[texto.pequeno, numeros]}>
                A {(foto.eta.distancia_m / 1000).toFixed(1)} km{foto.eta.fuente === 'ESTIMADA' ? ' · tiempo estimado' : ' · según el tránsito de Managua'}
              </Text>
            )}
            <View style={sg.direccion}>
              <Icono nombre="location" tamano={22} tinta={color.marca500} />
              <View style={{ flex: 1 }}>
                <Text style={texto.micro}>Entrega en</Text>
                <Text style={[texto.cuerpo, { color: color.tinta900, fontWeight: '600' }]}>{foto.entrega.calle}</Text>
              </View>
            </View>
            {foto.repartidor && foto.estado !== 'ENTREGADO' && (
              <Text style={texto.pequeno}>Tu repartidor: {textoPromedio(foto.calificacion_repartidor)}</Text>
            )}
            <Text style={texto.pequeno}>Pedido #{pedidoId.slice(0, 8)}</Text>
            {pedido?.estado === 'ENTREGADO' && pedido.entregado_en && Date.now() - Date.parse(pedido.entregado_en) <= PLAZO_CALIFICAR_MS && (
              <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: espacio.md }}>
                {puedeCalificar(pedido) ? (
                  <CalificarPedido
                    api={api}
                    pedidoId={pedidoId}
                    alVencer={alVencer}
                    alCalificar={(e) => setPedido((p) => p && { ...p, calificacion: { ...e, creada_en: new Date().toISOString() } })}
                  />
                ) : (
                  pedido.calificacion && <Mensaje texto={`¡Gracias por calificar! Comercio ★ ${pedido.calificacion.comercio} · Repartidor ★ ${pedido.calificacion.repartidor}`} tono="exito" />
                )}
                <DejarPropina api={api} pedidoId={pedidoId} alVencer={alVencer} />
              </ScrollView>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const l = StyleSheet.create({
  hero: { backgroundColor: color.marca500, paddingBottom: 52, paddingHorizontal: espacio.xxl, alignItems: 'center', gap: espacio.sm },
  emojis: { fontSize: 34, letterSpacing: 6, marginBottom: espacio.sm },
  logo: { color: color.blanco, fontSize: 52, fontWeight: '900', letterSpacing: -2 },
  lema: { color: 'rgba(255,255,255,0.9)', fontSize: 16, fontWeight: '500', textAlign: 'center' },
  hoja: { flex: 1, backgroundColor: color.fondo, borderTopLeftRadius: radio.xl + 8, borderTopRightRadius: radio.xl + 8, marginTop: -28, paddingTop: espacio.xxl },
  formulario: { gap: espacio.lg, paddingHorizontal: espacio.xxl, maxWidth: 440, width: '100%', alignSelf: 'center' },
});

const sg = StyleSheet.create({
  velo: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: 'rgba(255,255,255,0.85)' },
  arriba: { position: 'absolute', left: espacio.lg, right: espacio.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pildora: { backgroundColor: color.blanco, borderRadius: radio.full, padding: 4 },
  hoja: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.blanco,
    borderTopLeftRadius: radio.xl,
    borderTopRightRadius: radio.xl,
    padding: espacio.xl,
    paddingTop: espacio.md,
    gap: espacio.md,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
    ...sombra.lg,
  },
  agarre: { width: 40, height: 5, borderRadius: 3, backgroundColor: color.tinta200, alignSelf: 'center', marginBottom: espacio.xs },
  eta: { alignItems: 'center', backgroundColor: color.tinta900, borderRadius: radio.md, paddingVertical: 6, paddingHorizontal: 12 },
  etaNumero: { color: color.blanco, fontSize: 22, fontWeight: '800' },
  etaUnidad: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '700' },
  direccion: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, backgroundColor: color.fondo, borderRadius: radio.md, padding: espacio.md },
});
