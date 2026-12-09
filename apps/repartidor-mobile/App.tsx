import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { crearApi, crearManejoDeSesion, ErrorApi, login, SesionVencida, type Asignacion, type ManejoDeSesion, type Punto, type Sesion } from './src/api';
import { INTERVALO_UBICACION_MS } from './src/config';
import { EmisorUbicacion } from './src/emisor';
import { destinoDe, etapaDe } from './src/etapa';
import { anchosDeBarras, cordobas, nombreDelDia, textoCalificacion, textoMovimiento, type MiCalificacion, type MisGanancias } from './src/ganancias';
import { desactivarAvisos, type EstadoAvisos, type PreferenciaDeAviso } from './src/push';
import { useAvisos } from './src/push-expo';
import { avanzar } from './src/simulador';
import { color, espacio, numeros, radio, sombra, texto } from './src/tema';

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
    <View style={{ flex: 1, backgroundColor: sesion ? color.fondo : color.tinta900 }}>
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
    <ScrollView contentContainerStyle={s.login}>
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
        setError('Sin permiso de ubicación. Actívalo en el celular, o usa la ubicación simulada para probar.');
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
  const iniciales = nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  return (
    <ScrollView contentContainerStyle={s.panel}>
      <View style={s.entre}>
        <View style={s.fila}>
          <View style={s.avatar}>
            <Text style={{ fontWeight: '800', color: color.blanco }}>{iniciales || '?'}</Text>
          </View>
          <View>
            <Text style={texto.micro}>Repartidor</Text>
            <Text style={texto.tituloMd}>{nombre}</Text>
          </View>
        </View>
        <Boton texto="Salir" alTocar={salir} variante="fantasma" chico />
      </View>

      {/* Estado de conexión: lo más importante de la pantalla. */}
      <View style={[s.estado, conectado ? s.estadoOn : s.estadoOff]}>
        <View style={s.entre}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[s.estadoTitulo, { color: conectado ? color.blanco : color.tinta900 }]}>{conectado ? 'Estás conectado' : 'Estás desconectado'}</Text>
            <Text style={{ color: conectado ? 'rgba(255,255,255,0.85)' : color.tinta500, fontSize: 14 }}>
              {conectado ? 'Despacho te puede asignar pedidos cercanos.' : 'Conéctate para empezar a recibir pedidos.'}
            </Text>
          </View>
          <Switch
            value={conectado}
            onValueChange={(v) => void cambiarConexion(v)}
            accessibilityLabel="Conectado"
            trackColor={{ false: color.tinta300, true: 'rgba(255,255,255,0.45)' }}
            thumbColor={color.blanco}
          />
        </View>
        <View style={[s.gps, { backgroundColor: conectado ? 'rgba(255,255,255,0.15)' : color.tinta100 }]}>
          <Text style={{ fontSize: 14 }}>📡</Text>
          <Text style={[{ flex: 1, fontSize: 13, color: conectado ? color.blanco : color.tinta500 }, numeros]}>
            {ultima
              ? `Ubicación enviada a las ${ultima.hora.toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Todavía no se envió ninguna ubicación.'}
          </Text>
        </View>
      </View>

      {error && (
        <Text style={[s.mensaje, { backgroundColor: color.peligro50, color: color.peligro500 }]} accessibilityRole="alert">
          {error}
        </Text>
      )}

      <Text style={texto.tituloLg}>Pedido asignado</Text>
      {asignacion ? (
        <Tarjeta>
          <View style={s.entre}>
            <Text style={[texto.tituloMd, { fontFamily: 'monospace' }]}>📦 #{asignacion.pedido_id.slice(0, 8)}</Text>
            <View style={[s.insignia, { backgroundColor: haciaEntrega ? color.info50 : color.marca50 }]}>
              <Text style={{ color: haciaEntrega ? color.info500 : color.marca700, fontWeight: '700', fontSize: 12 }}>{etapa?.insignia}</Text>
            </View>
          </View>

          <Parada
            numero={1}
            titulo="Retirar en el comercio"
            detalle={asignacion.retiro ? `${asignacion.retiro.lat.toFixed(5)}, ${asignacion.retiro.lng.toFixed(5)}` : 'El comercio no cargó su ubicación'}
            hecha={haciaEntrega}
            activa={!haciaEntrega}
          />
          <View style={s.conector} />
          <Parada numero={2} titulo="Entregar al cliente" detalle={asignacion.entrega.calle} activa={haciaEntrega} />

          {etapa?.aviso && (
            <Text style={[s.mensaje, { backgroundColor: color.aviso50, color: color.tinta700, marginTop: espacio.sm }]} accessibilityRole="text">
              {'👨‍🍳  ' + etapa.aviso}
            </Text>
          )}
          {etapa?.accion && (
            <Boton
              texto={enviando ? 'Enviando…' : etapa.accion.tipo === 'retirado' ? `🛍️  ${etapa.accion.texto}` : `✓  ${etapa.accion.texto}`}
              alTocar={() => void avanzarPaso(etapa.accion!.tipo)}
              deshabilitado={enviando}
              variante={etapa.accion.tipo === 'entregado' ? 'exito' : undefined}
              estilo={{ marginTop: espacio.sm }}
            />
          )}
        </Tarjeta>
      ) : (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <View style={[s.vacio, { backgroundColor: conectado ? color.exito50 : color.tinta100 }]}>
            <Text style={{ fontSize: 34 }}>{conectado ? '⏳' : '😴'}</Text>
          </View>
          <Text style={texto.tituloMd}>{conectado ? 'Esperando un pedido…' : 'Sin pedido asignado'}</Text>
          <Text style={[texto.pequeno, { textAlign: 'center', maxWidth: 280 }]}>
            {conectado ? 'Cuando un cliente pague cerca de ti, aparece aquí.' : 'Mantente conectado para recibir uno.'}
          </Text>
        </Tarjeta>
      )}

      <Tarjeta estilo={{ backgroundColor: color.aviso50, borderColor: '#F7E3B5' }}>
        <View style={s.entre}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[texto.tituloMd, { fontSize: 15 }]}>🧪 Ubicación simulada</Text>
            <Text style={texto.pequeno}>Para probar sin GPS: la moto avanza sola hacia el comercio y después hacia el cliente.</Text>
          </View>
          <Switch
            value={simulado}
            onValueChange={setSimulado}
            accessibilityLabel="Ubicación simulada"
            trackColor={{ false: color.tinta300, true: color.aviso500 }}
            thumbColor={color.blanco}
          />
        </View>
      </Tarjeta>

      <TarjetaGanancias api={api} alVencer={alVencer} />

      <TarjetaAvisos api={api} estado={avisos} alVencer={alVencer} />

      <Boton texto="Cerrar sesión en todos los dispositivos" alTocar={cerrarTodas} variante="fantasma" chico />
    </ScrollView>
  );
}

const POR_QUE_NO: Record<Exclude<EstadoAvisos['estado'], 'activos'>, string> = {
  'sin-permiso': 'Sin permiso para avisos: actívalo en Ajustes → Notificaciones.',
  'no-disponible': 'Este dispositivo no recibe avisos (por ejemplo, en el navegador). Las preferencias igual se guardan.',
};

/** Cada cuánto se refrescan la calificación y las ganancias (las propinas llegan cuando el cliente quiere). */
const INTERVALO_GANANCIAS_MS = 60_000;

/** (Fase 20 y 21) Cómo te califican y cuánto ganaste, según el libro contable: hoy, cada día y cada movimiento. */
function TarjetaGanancias({ api, alVencer }: { api: ReturnType<typeof crearApi>; alVencer: () => void }) {
  const [calificacion, setCalificacion] = useState<MiCalificacion | null>(null);
  const [ganancias, setGanancias] = useState<MisGanancias | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let vivo = true;
    const leer = () =>
      Promise.all([api.miCalificacion(), api.misGanancias(7)])
        .then(([c, g]) => {
          if (!vivo) return;
          setCalificacion(c);
          setGanancias(g);
          setError(false);
        })
        .catch((err) => (err instanceof SesionVencida ? alVencer() : vivo && setError(true)));
    void leer();
    const timer = setInterval(leer, INTERVALO_GANANCIAS_MS);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  const hoy = ganancias?.por_dia[0]?.dia ?? '';
  const anchos = ganancias ? anchosDeBarras(ganancias.por_dia) : [];

  return (
    <Tarjeta estilo={{ gap: espacio.md }}>
      <Text style={[texto.tituloMd, { fontSize: 15 }]}>💰 Tus ganancias</Text>
      {error && <Text style={[texto.pequeno, { color: color.peligro500 }]}>No se pudieron leer.</Text>}
      {ganancias && (
        <>
          <View style={s.entre}>
            <View style={{ gap: 2 }}>
              <Text style={texto.pequeno}>Hoy</Text>
              <Text style={[texto.tituloMd, numeros, { fontSize: 24 }]}>{cordobas(ganancias.hoy_centavos)}</Text>
            </View>
            <View style={{ gap: 2, alignItems: 'flex-end' }}>
              <Text style={texto.pequeno}>En total</Text>
              <Text style={[texto.tituloMd, numeros]}>{cordobas(ganancias.saldo_centavos)}</Text>
            </View>
          </View>
          <View style={{ gap: 6 }} accessibilityLabel="Ganancias de los últimos 7 días">
            {ganancias.por_dia.map((d, i) => (
              <View key={d.dia} style={[s.entre, { gap: espacio.sm }]}>
                <Text style={[texto.pequeno, { width: 76 }]}>{nombreDelDia(d.dia, hoy)}</Text>
                <View style={{ flex: 1, height: 8, borderRadius: radio.full, backgroundColor: color.tinta100, overflow: 'hidden' }}>
                  <View style={{ width: `${Math.round(anchos[i] * 100)}%`, height: '100%', backgroundColor: color.exito500 }} />
                </View>
                <Text style={[texto.pequeno, numeros, { width: 92, textAlign: 'right', color: color.tinta900 }]}>{cordobas(d.total_centavos)}</Text>
              </View>
            ))}
          </View>
          {ganancias.movimientos.slice(0, 5).map((m) => (
            <View key={`${m.asiento_id}`} style={s.entre}>
              <Text style={[texto.pequeno, { flex: 1 }]}>{textoMovimiento(m)}</Text>
              <Text style={[texto.pequeno, numeros, { color: m.monto_centavos < 0 ? color.peligro500 : color.exito500, fontWeight: '700' }]}>
                {m.monto_centavos > 0 ? '+' : ''}
                {cordobas(m.monto_centavos)}
              </Text>
            </View>
          ))}
          {ganancias.movimientos.length === 0 && <Text style={texto.pequeno}>Todavía no hay movimientos: tu primera entrega aparece aquí.</Text>}
        </>
      )}
      {calificacion && <Text style={[texto.pequeno, numeros]}>⭐ {textoCalificacion(calificacion)}</Text>}
    </Tarjeta>
  );
}

/** (Fase 19) Qué avisos suenan en el celular. La bandeja de notificaciones los guarda igual. */
function TarjetaAvisos({ api, estado, alVencer }: { api: ReturnType<typeof crearApi>; estado: EstadoAvisos | null; alVencer: () => void }) {
  const [lista, setLista] = useState<PreferenciaDeAviso[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fallar = (err: unknown, mensaje: string) => (err instanceof SesionVencida ? alVencer() : setError(mensaje));

  useEffect(() => {
    let vivo = true;
    api
      .preferenciasDeAvisos()
      .then((l) => vivo && setLista(l))
      .catch((err) => vivo && fallar(err, 'No se pudieron leer tus avisos.'));
    return () => {
      vivo = false;
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cambiar(tipo: string, activa: boolean) {
    setError(null);
    const antes = lista;
    setLista((l) => l?.map((p) => (p.tipo === tipo ? { ...p, activa } : p)) ?? l);
    try {
      setLista(await api.cambiarPreferenciasDeAvisos({ [tipo]: activa }));
    } catch (err) {
      setLista(antes);
      fallar(err, 'No se pudo guardar el cambio.');
    }
  }

  return (
    <Tarjeta estilo={{ gap: espacio.sm }}>
      <Text style={[texto.tituloMd, { fontSize: 15 }]}>🔔 Avisos</Text>
      {estado && estado.estado !== 'activos' && <Text style={[texto.pequeno, { color: color.aviso500 }]}>{POR_QUE_NO[estado.estado]}</Text>}
      {error && <Text style={[texto.pequeno, { color: color.peligro500 }]}>{error}</Text>}
      {lista?.map((p) => (
        <View key={p.tipo} style={s.entre}>
          <Text style={[texto.pequeno, { flex: 1, paddingRight: espacio.md }]}>{p.descripcion}</Text>
          <Switch
            value={p.activa}
            onValueChange={(v) => void cambiar(p.tipo, v)}
            accessibilityLabel={p.descripcion}
            trackColor={{ false: color.tinta300, true: color.marca500 }}
            thumbColor={color.blanco}
          />
        </View>
      ))}
    </Tarjeta>
  );
}

function Parada({ numero, titulo, detalle, hecha, activa }: { numero: number; titulo: string; detalle: string; hecha?: boolean; activa?: boolean }) {
  return (
    <View style={[s.fila, { alignItems: 'flex-start' }]}>
      <View style={[s.paradaNumero, hecha ? { backgroundColor: color.exito500 } : activa ? { backgroundColor: color.marca500 } : { backgroundColor: color.tinta200 }]}>
        <Text style={{ color: hecha || activa ? color.blanco : color.tinta500, fontWeight: '800' }}>{hecha ? '✓' : numero}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[texto.cuerpo, { fontWeight: '700', color: hecha ? color.tinta500 : color.tinta900 }]}>{titulo}</Text>
        <Text style={texto.pequeno}>{detalle}</Text>
      </View>
    </View>
  );
}

async function leerGps(): Promise<Punto> {
  const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: coords.latitude, lng: coords.longitude };
}

function Tarjeta({ children, estilo }: { children: ReactNode; estilo?: StyleProp<ViewStyle> }) {
  return <View style={[s.tarjeta, estilo]}>{children}</View>;
}

function Boton({
  texto: contenido,
  alTocar,
  deshabilitado,
  variante = 'principal',
  chico,
  estilo,
}: {
  texto: string;
  alTocar: () => void;
  deshabilitado?: boolean;
  variante?: 'principal' | 'exito' | 'fantasma';
  chico?: boolean;
  estilo?: StyleProp<ViewStyle>;
}) {
  const fondo = { principal: color.marca500, exito: color.exito500, fantasma: 'transparent' }[variante];
  return (
    <Pressable
      onPress={alTocar}
      disabled={deshabilitado}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.boton,
        chico && { minHeight: 36, paddingVertical: 8, paddingHorizontal: espacio.md },
        { backgroundColor: fondo },
        variante !== 'fantasma' && sombra.sm,
        pressed && { opacity: 0.85 },
        deshabilitado && { opacity: 0.5 },
        estilo,
      ]}
    >
      <Text style={[s.botonTexto, { color: variante === 'fantasma' ? color.tinta900 : color.blanco }]}>{contenido}</Text>
    </Pressable>
  );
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
  panel: { padding: espacio.lg, gap: espacio.lg, maxWidth: 520, width: '100%', alignSelf: 'center', paddingBottom: espacio.xxxl },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.md },
  entre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espacio.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.tinta900, alignItems: 'center', justifyContent: 'center' },
  estado: { borderRadius: radio.xl, padding: espacio.xl, gap: espacio.lg },
  estadoOn: { backgroundColor: color.exito500, ...sombra.md },
  estadoOff: { backgroundColor: color.blanco, borderWidth: 1, borderColor: color.tinta200 },
  estadoTitulo: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  gps: { flexDirection: 'row', alignItems: 'center', gap: espacio.sm, borderRadius: radio.md, paddingVertical: 10, paddingHorizontal: espacio.md },
  tarjeta: { backgroundColor: color.blanco, borderRadius: radio.lg, padding: espacio.lg, gap: espacio.md, borderWidth: 1, borderColor: color.tinta200, ...sombra.sm },
  insignia: { borderRadius: radio.full, paddingVertical: 4, paddingHorizontal: 10 },
  paradaNumero: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  conector: { width: 2, height: 18, backgroundColor: color.tinta200, marginLeft: 14, marginVertical: -6 },
  vacio: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: espacio.sm },
  boton: { borderRadius: radio.md, paddingVertical: 14, paddingHorizontal: espacio.xl, alignItems: 'center', justifyContent: 'center', minHeight: 50 },
  botonTexto: { fontWeight: '700', fontSize: 16 },
});
