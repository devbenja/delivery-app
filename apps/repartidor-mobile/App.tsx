import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { crearApi, crearManejoDeSesion, ErrorApi, login, SesionVencida, type Asignacion, type ManejoDeSesion, type Punto, type Sesion } from './src/api';
import { INTERVALO_UBICACION_MS } from './src/config';
import { Cuenta, iniciales } from './src/Cuenta';
import { EmisorUbicacion } from './src/emisor';
import { destinoDe, etapaDe } from './src/etapa';
import { Ganancias } from './src/GananciasPantalla';
import { BarraDePestanas, Icono, IconoEnCirculo, Pantalla, Raiz, useAtras, useMargenes, type Pestana } from './src/pantalla';
import { desactivarAvisos } from './src/push';
import { useAvisos } from './src/push-expo';
import { enlaceDeRuta } from './src/ruta';
import { avanzar } from './src/simulador';
import { color, espacio, numeros, radio, sombra, texto } from './src/tema';
import { Boton, Mensaje, Tarjeta } from './src/ui';

type ClavePestana = 'entregas' | 'ganancias' | 'cuenta';

export default function App() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Uno por login: renueva la pulsera (access token) cuando vence, sin volver a dibujar la pantalla.
  const manejo = useMemo(() => (sesion ? crearManejoDeSesion(sesion) : null), [sesion]);

  function salir(mensaje: string | null) {
    setSesion(null);
    setAviso(mensaje);
  }

  return (
    <Raiz fondo={sesion ? color.fondo : color.tinta900}>
      <StatusBar style={sesion ? 'dark' : 'light'} />
      {sesion && manejo ? (
        <Panel
          sesion={sesion}
          manejo={manejo}
          alSalir={() => {
            void manejo.cerrar();
            salir(null);
          }}
          alCerradas={() => salir('Cerraste la sesión en todos tus dispositivos.')}
          alVencer={() => salir('Tu sesión venció. Vuelve a entrar.')}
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
  const margen = useMargenes();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.login, { paddingTop: margen.top + espacio.xxl, paddingBottom: margen.bottom + espacio.xxl }]}>
      <View style={{ alignItems: 'center', gap: espacio.sm, marginBottom: espacio.xxxl }}>
        <View style={s.logoCirculo}>
          <Text style={{ fontSize: 44 }}>🛵</Text>
        </View>
        <Text style={s.logo}>antojo</Text>
        <Text style={s.logoSub}>REPARTIDORES</Text>
      </View>
      <Text style={s.etiquetaOscura}>Email</Text>
      <TextInput
        style={s.campoOscuro}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        placeholder="tu@correo.com"
        placeholderTextColor="rgba(255,255,255,0.35)"
        accessibilityLabel="Email"
      />
      <Text style={s.etiquetaOscura}>Contraseña</Text>
      <TextInput style={s.campoOscuro} value={password} onChangeText={setPassword} secureTextEntry accessibilityLabel="Contraseña" onSubmitEditing={entrar} />
      {mensaje && (
        <Text style={[s.mensaje, { backgroundColor: 'rgba(220,38,38,0.15)', color: '#FCA5A5' }]} accessibilityRole="alert">
          {mensaje}
        </Text>
      )}
      <Boton texto={enviando ? 'Entrando…' : 'Entrar'} alTocar={entrar} deshabilitado={enviando} estilo={{ marginTop: espacio.lg }} />
      <Text style={[texto.pequeno, { color: 'rgba(255,255,255,0.45)', textAlign: 'center', marginTop: espacio.xl }]}>Entregas en Managua, con la ruta en tu celular.</Text>
    </ScrollView>
  );
}

/** Punto de partida de la moto simulada: unos 1 km al norte del centro de Managua. */
const INICIO_SIMULADO: Punto = { lat: 12.1454, lng: -86.2514 };
const PASO_SIMULADO_M = 150;

function Panel({
  sesion,
  manejo,
  alSalir,
  alCerradas,
  alVencer,
}: {
  sesion: Sesion;
  manejo: ManejoDeSesion;
  alSalir: () => void;
  /** Se cerraron todas las sesiones, también esta. */
  alCerradas: () => void;
  alVencer: () => void;
}) {
  const api = useMemo(() => crearApi(manejo), [manejo]);
  // Avisos al celular (Fase 19): "te tocó un pedido" aunque la app esté cerrada. Tocar uno solo abre la app:
  // el pedido asignado ya se ve en esta pantalla.
  const avisos = useAvisos(api, () => undefined);
  const tokenDeEsteCelular = avisos?.estado === 'activos' ? avisos.token : null;
  const salir = () => void desactivarAvisos(api, tokenDeEsteCelular).finally(alSalir);
  const cerrarTodas = () =>
    desactivarAvisos(api, tokenDeEsteCelular)
      .then(() => api.cerrarTodasLasSesiones())
      .then(alCerradas)
      .catch((err) => err instanceof SesionVencida && alVencer());
  const [pestana, setPestana] = useState<ClavePestana>('entregas');
  useAtras(pestana === 'entregas' ? null : () => setPestana('entregas'));
  const [conectado, setConectado] = useState(false);
  const [simulado, setSimulado] = useState(false);
  const [ultima, setUltima] = useState<{ punto: Punto; hora: Date } | null>(null);
  const [asignacion, setAsignacion] = useState<Asignacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Refs: el emisor corre fuera de React y necesita leer siempre el valor más nuevo.
  const asignacionRef = useRef<Asignacion | null>(null);
  const posicionSimulada = useRef<Punto>(INICIO_SIMULADO);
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

  /** La moto simulada va al comercio hasta retirarlo y después a la entrega (lo dice despacho, ver destinoDe). */
  function moverSimulado(): Punto {
    const destino = asignacionRef.current ? destinoDe(asignacionRef.current) : null;
    if (destino) posicionSimulada.current = avanzar(posicionSimulada.current, destino, PASO_SIMULADO_M);
    return posicionSimulada.current;
  }

  async function cambiarConexion(valor: boolean) {
    setError(null);
    if (valor && !simulado) {
      const permiso = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (!permiso?.granted) {
        setError('Sin permiso de ubicación. Actívalo en el celular, o usa la ubicación simulada (en Cuenta) para probar.');
        return;
      }
    }
    setConectado(valor);
  }

  /** Retirado o entregado: despacho valida el paso (409 si no corresponde) y después se vuelve a preguntar. */
  async function avanzarPaso(tipo: 'retirado' | 'entregado') {
    if (!asignacion || enviando) return;
    setEnviando(true);
    try {
      await (tipo === 'retirado' ? api.marcarRetirado : api.marcarEntregado)(asignacion.pedido_id);
      setError(null);
    } catch (err) {
      manejarError(err);
    }
    try {
      const pedido = await api.miAsignacion();
      asignacionRef.current = pedido;
      setAsignacion(pedido);
    } catch (err) {
      manejarError(err);
    }
    setEnviando(false);
  }

  const etapa = asignacion ? etapaDe(asignacion) : null;
  const haciaEntrega = etapa?.clave === 'entregar';
  const nombre = sesion.usuario.nombre;
  const tinta = conectado ? color.blanco : color.tinta900;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        {pestana === 'ganancias' && <Ganancias api={api} alVencer={alVencer} />}
        {pestana === 'cuenta' && (
          <Cuenta nombre={nombre} api={api} avisos={avisos} simulado={simulado} alSimular={setSimulado} alSalir={salir} alCerrarTodas={cerrarTodas} alVencer={alVencer} />
        )}
        {pestana === 'entregas' && (
          <Pantalla
            conPestanas
            cabecera={
              <View style={s.fila}>
                <View style={s.avatar} aria-hidden>
                  <Text style={{ fontWeight: '800', color: color.blanco }}>{iniciales(nombre)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={texto.micro}>Repartidor</Text>
                  <Text style={texto.tituloMd} numberOfLines={1}>
                    {nombre}
                  </Text>
                </View>
              </View>
            }
            derecha={
              <View style={[s.insignia, { backgroundColor: conectado ? color.exito50 : color.tinta100 }]}>
                <View style={[s.puntito, { backgroundColor: conectado ? color.exito500 : color.tinta500 }]} />
                <Text style={{ color: conectado ? color.exito500 : color.tinta500, fontWeight: '700', fontSize: 12 }}>{conectado ? 'En línea' : 'Fuera de línea'}</Text>
              </View>
            }
          >
            {/* Estado de conexión: lo más importante de la pantalla. */}
            <View style={[s.estado, conectado ? s.estadoOn : s.estadoOff]}>
              <View style={{ gap: 4 }}>
                <Text style={[s.estadoTitulo, { color: tinta }]}>{conectado ? 'Estás conectado' : 'Estás desconectado'}</Text>
                <Text style={{ color: conectado ? 'rgba(255,255,255,0.9)' : color.tinta500, fontSize: 14 }}>
                  {conectado ? 'Te podemos asignar pedidos cercanos.' : 'Conéctate para empezar a recibir pedidos.'}
                </Text>
              </View>
              {conectado && (
                <View style={[s.fila, { gap: espacio.sm }]}>
                  <Icono nombre={simulado ? 'flask' : 'locate'} tamano={16} tinta={color.blanco} />
                  <Text style={[{ flex: 1, fontSize: 13, color: color.blanco }, numeros]}>
                    {simulado ? 'Ubicación simulada · ' : ''}
                    {ultima ? `Enviada a las ${ultima.hora.toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Buscando tu ubicación…'}
                  </Text>
                </View>
              )}
              <Boton texto={conectado ? 'Desconectarme' : 'Conectarme'} icono="power" variante={conectado ? 'claro' : 'principal'} alTocar={() => void cambiarConexion(!conectado)} />
            </View>

            {error && <Mensaje texto={error} />}

            <Text style={texto.tituloLg}>Pedido asignado</Text>
            {asignacion ? (
              <Tarjeta>
                <View style={s.entre}>
                  <Text style={texto.tituloMd}>#{asignacion.pedido_id.slice(0, 8)}</Text>
                  <View style={[s.insignia, { backgroundColor: haciaEntrega ? color.info50 : color.marca50 }]}>
                    <Text style={{ color: haciaEntrega ? color.info500 : color.marca700, fontWeight: '700', fontSize: 12 }}>{etapa?.insignia}</Text>
                  </View>
                </View>

                <View>
                  <Parada
                    numero={1}
                    titulo="Retirar en el comercio"
                    detalle={haciaEntrega ? 'Retirado' : asignacion.retiro ? 'Toca "Cómo llegar" para ver la ruta' : 'El comercio no cargó su ubicación'}
                    hecha={haciaEntrega}
                    activa={!haciaEntrega}
                    punto={asignacion.retiro}
                  />
                  <View style={[s.conector, haciaEntrega && { backgroundColor: color.exito500 }]} />
                  <Parada numero={2} titulo="Entregar al cliente" detalle={asignacion.entrega.calle} indicaciones={asignacion.entrega.referencia} activa={haciaEntrega} punto={asignacion.entrega} />
                </View>

                {etapa?.aviso && <Mensaje texto={etapa.aviso} tono="aviso" />}
                {etapa?.accion && (
                  <Boton
                    texto={enviando ? 'Enviando…' : etapa.accion.texto}
                    icono={etapa.accion.tipo === 'retirado' ? 'bag-check' : 'checkmark-circle'}
                    alTocar={() => void avanzarPaso(etapa.accion!.tipo)}
                    deshabilitado={enviando}
                    variante={etapa.accion.tipo === 'entregado' ? 'exito' : 'principal'}
                  />
                )}
              </Tarjeta>
            ) : (
              <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
                <IconoEnCirculo nombre={conectado ? 'hourglass-outline' : 'moon-outline'} fondo={conectado ? color.exito50 : color.tinta100} tinta={conectado ? color.exito500 : color.tinta500} tamano={72} />
                <Text style={texto.tituloMd}>{conectado ? 'Esperando un pedido…' : 'Sin pedido asignado'}</Text>
                <Text style={[texto.pequeno, { textAlign: 'center', maxWidth: 280 }]}>
                  {conectado ? 'Cuando un cliente pague cerca de ti, aparece aquí.' : 'Mantente conectado para recibir uno.'}
                </Text>
              </Tarjeta>
            )}
          </Pantalla>
        )}
      </View>
      <BarraDePestanas
        pestanas={PESTANAS.map((p) => (p.clave === 'entregas' ? { ...p, punto: asignacion !== null && pestana !== 'entregas' } : p))}
        activa={pestana}
        alElegir={setPestana}
      />
    </View>
  );
}

const PESTANAS: Pestana<ClavePestana>[] = [
  { clave: 'entregas', texto: 'Entregas', icono: 'bicycle-outline', iconoActivo: 'bicycle' },
  { clave: 'ganancias', texto: 'Ganancias', icono: 'wallet-outline', iconoActivo: 'wallet' },
  { clave: 'cuenta', texto: 'Cuenta', icono: 'person-outline', iconoActivo: 'person' },
];

function Parada({
  numero,
  titulo,
  detalle,
  indicaciones,
  hecha,
  activa,
  punto,
}: {
  numero: number;
  titulo: string;
  detalle: string;
  /** (Fase 25) Cómo llegar, escrito por el cliente. */
  indicaciones?: string;
  hecha?: boolean;
  activa?: boolean;
  /** Para abrir la ruta en la app de mapas; solo se ofrece en la parada que toca. */
  punto: Punto | null;
}) {
  return (
    <View style={[s.fila, { alignItems: 'flex-start' }]}>
      <View style={[s.paradaNumero, { backgroundColor: hecha ? color.exito500 : activa ? color.marca500 : color.tinta200 }]}>
        {hecha ? <Icono nombre="checkmark" tamano={18} tinta={color.blanco} /> : <Text style={{ color: activa ? color.blanco : color.tinta500, fontWeight: '800' }}>{numero}</Text>}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[texto.cuerpo, { fontWeight: '700', color: hecha ? color.tinta500 : color.tinta900 }]}>{titulo}</Text>
        <Text style={texto.pequeno}>{detalle}</Text>
        {indicaciones && <Text style={[texto.cuerpo, { color: color.tinta900 }]}>“{indicaciones}”</Text>}
        {activa && punto && (
          <Pressable
            onPress={() => void Linking.openURL(enlaceDeRuta(punto)).catch(() => undefined)}
            accessibilityRole="link"
            aria-label={`Cómo llegar: ${titulo}`}
            style={({ pressed }) => [s.comoLlegar, pressed && { opacity: 0.7 }]}
          >
            <Icono nombre="navigate" tamano={18} tinta={color.info500} />
            <Text style={{ color: color.info500, fontWeight: '700', fontSize: 14 }}>Cómo llegar</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

async function leerGps(): Promise<Punto> {
  const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: coords.latitude, lng: coords.longitude };
}

const s = StyleSheet.create({
  login: { flexGrow: 1, justifyContent: 'center', padding: espacio.xxl, gap: espacio.sm, maxWidth: 420, width: '100%', alignSelf: 'center' },
  logoCirculo: { width: 88, height: 88, borderRadius: 44, backgroundColor: color.marca500, alignItems: 'center', justifyContent: 'center', ...sombra.md },
  logo: { color: color.blanco, fontSize: 40, fontWeight: '900', letterSpacing: -1.5 },
  logoSub: { color: color.marca500, fontSize: 12, fontWeight: '800', letterSpacing: 4 },
  etiquetaOscura: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: '700', marginTop: espacio.sm },
  campoOscuro: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: radio.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: color.blanco,
  },
  mensaje: { borderRadius: radio.sm, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: '600', overflow: 'hidden', marginTop: espacio.sm },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.md },
  entre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espacio.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.tinta900, alignItems: 'center', justifyContent: 'center' },
  estado: { borderRadius: radio.xl, padding: espacio.xl, gap: espacio.lg },
  estadoOn: { backgroundColor: color.exito500, ...sombra.md },
  estadoOff: { backgroundColor: color.blanco, borderWidth: 1, borderColor: color.tinta200 },
  estadoTitulo: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  insignia: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radio.full, paddingVertical: 4, paddingHorizontal: 10 },
  paradaNumero: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  conector: { width: 2, height: 18, backgroundColor: color.tinta200, marginLeft: 14, marginVertical: 4 },
  puntito: { width: 7, height: 7, borderRadius: 4 },
  comoLlegar: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: color.info50, borderRadius: radio.full, paddingHorizontal: espacio.lg, minHeight: 44, marginTop: espacio.sm },
});
