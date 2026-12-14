// Pantallas de compra: elegir comercio → armar el carrito → pedir → (saga) reservar, pagar → seguir la moto.
// Cada paso de la saga lo decide el backend; la app solo mira el estado del pedido y muestra la pantalla que toca.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { crearApi, ErrorApi, SesionVencida, type Comercio, type CotizacionEnvio, type ManejoDeSesion, type Pago, type Pedido, type ProductoEncontrado, type Usuario } from './api';
import { agruparPorComercio, debeBuscar, ESPERA_BUSQUEDA_MS, separarDestacado, textoABuscar } from './busqueda';
import { cotizacionVigente, estadoDeApertura, type Apertura, type Semana } from './envio';
import { carritoParaRepetir, etiquetaEstado, pedidoEnCurso, resumenDeItems } from './mis-pedidos';
import { codigoValido, cuponParaElCarrito, normalizarCodigo, totalConDescuento, type CuponAplicado } from './cupon';
import { textoPromedio } from './calificar';
import { aDireccionDeEntrega } from './direcciones';
import { Direcciones, type Libreta } from './DireccionesPantalla';
import { agregar, cantidadDe, carritoVacio, itemsDelPedido, quitar, totalCentavos, unidades, type Carrito, type ProductoMenu } from './carrito';
import {
  formatearPrecio,
  IntentoDePago,
  pantallaDelPedido,
  pasoDelPedido,
  PASOS_DEL_PEDIDO,
  TARJETAS_DE_PRUEBA,
  textoMotivo,
  textoRechazo,
} from './pedido-flujo';
import { BotonIcono, Icono, IconoEnCirculo, Pantalla, Pie, useAtras, useMargenes, type NombreIcono } from './pantalla';
import { color, espacio, numeros, radio, sombra, texto } from './tema';
import { fuenteDeFoto, porComercio, type Foto } from './fotos';
import { Boton, BotonRedondo, Campo, e, Ficha, ImagenConRespaldo, Insignia, Mensaje, Tarjeta } from './ui';
import { iconoComercio, iniciales, tonoDe } from './visual';

type Api = ReturnType<typeof crearApi>;

/** Cada cuánto se mira el estado del pedido mientras la saga avanza (reserva y confirmación tardan ~1 s). */
const INTERVALO_SAGA_MS = 1_000;

/** Cada cuánto se refresca la tarjeta "pedido en curso" del inicio. */
const INTERVALO_EN_CURSO_MS = 20_000;

const normalizar = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// ───────────────────────── Inicio ─────────────────────────

export function Inicio({
  usuario,
  api,
  libreta,
  alDirecciones,
  alElegirComercio,
  alSeguir,
  alCuenta,
}: {
  usuario: Usuario;
  api: Api;
  /** (Fase 25) A dónde va el próximo pedido. */
  libreta: Libreta;
  alDirecciones: () => void;
  /** `productoId`: el producto que se eligió en la búsqueda (Fase 17), para mostrarlo arriba del menú. */
  alElegirComercio: (c: Comercio, productoId?: string) => void;
  alSeguir: (pedidoId: string) => void;
  alCuenta: () => void;
}) {
  const [comercios, setComercios] = useState<Comercio[] | null>(null);
  /** Horario de cada comercio (Fase 14). `null` mientras carga o si no se pudo leer: entonces no se muestra la insignia. */
  const [horarios, setHorarios] = useState<Map<string, Semana> | null>(null);
  /** (Fase 18) La foto de cada comercio. Si no se pudo leer, se muestran los íconos. */
  const [fotos, setFotos] = useState<Map<string, Foto>>(new Map());
  /** (Fase 20) Promedio de estrellas por comercio; los que nadie calificó no están (se muestran como "Nuevo"). */
  const [estrellas, setEstrellas] = useState<Map<string, { promedio: number; cantidad: number }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  /** El pedido que todavía no llegó: va arriba de todo, es lo primero que se quiere ver. */
  const [enCurso, setEnCurso] = useState<Pedido | null>(null);
  /** Resultados de la búsqueda de productos (Fase 17): `null` si no se buscó; 'error' si falló. */
  const [encontrados, setEncontrados] = useState<ProductoEncontrado[] | 'error' | null>(null);

  // Si falla, simplemente no se muestra: el pedido sigue en "Mis pedidos".
  useEffect(() => {
    let vigente = true;
    const mirar = () =>
      api
        .misPedidos()
        .then((pagina) => vigente && setEnCurso(pedidoEnCurso(pagina.pedidos)))
        .catch(() => undefined);
    void mirar();
    const timer = setInterval(mirar, INTERVALO_EN_CURSO_MS);
    return () => {
      vigente = false;
      clearInterval(timer);
    };
  }, [api]);

  // Se busca cuando el cliente deja de escribir (no en cada tecla). Si escribe otra cosa antes de que llegue la
  // respuesta, la vieja se ignora: nunca se muestran resultados de un texto que ya no está en el campo.
  useEffect(() => {
    if (!debeBuscar(busqueda)) {
      setEncontrados(null);
      return;
    }
    let vigente = true;
    const timer = setTimeout(() => {
      api
        .buscarProductos(textoABuscar(busqueda))
        .then((lista) => vigente && setEncontrados(lista))
        .catch(() => vigente && setEncontrados('error'));
    }, ESPERA_BUSQUEDA_MS);
    return () => {
      vigente = false;
      clearTimeout(timer);
    };
  }, [api, busqueda]);

  useEffect(() => {
    api
      .comercios()
      .then(setComercios)
      .catch(() => setError('No se pudo cargar la lista de comercios.'));
    api
      .horarios()
      .then((lista) => setHorarios(new Map(lista.map((h) => [h.comercio_id, h.semana]))))
      .catch(() => setHorarios(null));
    api
      .fotosDeComercios()
      .then((lista) => setFotos(porComercio(lista)))
      .catch(() => undefined);
    api
      .calificacionesDeComercios()
      .then((lista) => setEstrellas(new Map(lista.map((c) => [c.comercio_id, { promedio: c.promedio, cantidad: c.cantidad }]))))
      .catch(() => setEstrellas(null));
  }, [api]);

  const filtro = normalizar(busqueda.trim());
  const visibles = (comercios ?? []).filter((c) => !filtro || normalizar(c.nombre).includes(filtro));
  const nombre = usuario.nombre.split(' ')[0];
  const grupos = Array.isArray(encontrados) && comercios ? agruparPorComercio(encontrados, comercios) : [];
  const buscandoProductos = debeBuscar(busqueda);

  return (
    <Pantalla
      conPestanas
      cabecera={
        <Pressable onPress={alDirecciones} accessibilityRole="button" aria-label="Cambiar la dirección de entrega" style={({ pressed }) => [e.fila, { gap: espacio.sm, minHeight: 44 }, pressed && { opacity: 0.6 }]}>
          <Icono nombre="location" tamano={24} tinta={color.marca500} />
          <View style={{ flex: 1 }}>
            <Text style={texto.micro}>Entregar en</Text>
            <Text style={[texto.tituloMd, { fontSize: 16 }]} numberOfLines={1}>
              {libreta.elegida ? `${libreta.elegida.nombre} · ${libreta.elegida.calle}` : libreta.lista ? 'Agrega tu dirección' : 'Managua, Nicaragua'}
            </Text>
          </View>
          <Icono nombre="chevron-down" tamano={18} tinta={color.tinta500} />
        </Pressable>
      }
      derecha={
        <Pressable onPress={alCuenta} accessibilityRole="button" aria-label="Mi cuenta" style={({ pressed }) => [s.avatar, { backgroundColor: tonoDe(usuario.nombre) }, pressed && { opacity: 0.7 }]}>
          <Text style={s.avatarTexto}>{iniciales(usuario.nombre)}</Text>
        </Pressable>
      }
    >
      <View style={{ gap: 4 }}>
        <Text style={texto.cuerpo}>Hola, {nombre} 👋</Text>
        <Text style={texto.tituloXl}>¿Qué se te antoja hoy?</Text>
      </View>

      <View style={s.buscador}>
        <Icono nombre="search" tamano={20} tinta={color.tinta500} />
        <TextInput
          value={busqueda}
          onChangeText={setBusqueda}
          placeholder="Buscar comercio o comida"
          placeholderTextColor={color.tinta500}
          accessibilityLabel="Buscar comercio o comida"
          returnKeyType="search"
          style={s.buscadorTexto}
        />
        {busqueda !== '' && (
          <Pressable onPress={() => setBusqueda('')} hitSlop={12} accessibilityRole="button" aria-label="Borrar la búsqueda">
            <Icono nombre="close-circle" tamano={20} tinta={color.tinta500} />
          </Pressable>
        )}
      </View>

      {enCurso && !buscandoProductos && <EnCurso pedido={enCurso} comercio={comercios?.find((c) => c.id === enCurso.comercio_id)?.nombre} alTocar={() => alSeguir(enCurso.id)} />}

      {buscandoProductos && (
        <View style={{ gap: espacio.md }} aria-label="Productos encontrados">
          <Text style={texto.tituloLg}>Productos</Text>
          {encontrados === 'error' && <Mensaje texto="No se pudo buscar. Prueba de nuevo." />}
          {encontrados === null && <View style={[s.esqueleto, { height: 84 }]} />}
          {Array.isArray(encontrados) && grupos.length === 0 && <Text style={texto.pequeno}>Ningún producto coincide con “{busqueda.trim()}”.</Text>}
          {grupos.map(({ comercio: c, productos }) => {
            const apertura = horarios ? estadoDeApertura(horarios.get(c.id)) : null;
            return (
              <Tarjeta key={c.id}>
                <View style={e.entre}>
                  <View style={[e.fila, { flex: 1 }]}>
                    <View style={[s.iconoCirculo, { backgroundColor: tonoDe(c.nombre), overflow: 'hidden' }]}>
                      <ImagenConRespaldo uri={fuenteDeFoto(fotos.get(c.id), 40)} estilo={{ width: 40, height: 40 }} respaldo={<Text style={{ fontSize: 20 }}>{iconoComercio(c.nombre)}</Text>} />
                    </View>
                    <Text style={[texto.tituloMd, { flex: 1 }]}>{c.nombre}</Text>
                  </View>
                  {apertura && <InsigniaApertura apertura={apertura} />}
                </View>
                {productos.map((p) => (
                  <Pressable
                    key={p.id}
                    onPress={() => alElegirComercio({ ...c, foto: fotos.get(c.id) ?? null }, p.id)}
                    accessibilityRole="button"
                    aria-label={`${p.nombre} en ${c.nombre}, ${formatearPrecio(p.precio_centavos)}${p.disponible ? '' : ' (agotado)'}`}
                    style={({ pressed }) => [e.fila, s.encontrado, !p.disponible && { opacity: 0.55 }, pressed && { backgroundColor: color.tinta100 }]}
                  >
                    <Ficha nombre={p.nombre} tamano={44} foto={p.foto} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[texto.cuerpo, { fontWeight: '700', color: color.tinta900 }]}>{p.nombre}</Text>
                      {p.descripcion && (
                        <Text style={texto.pequeno} numberOfLines={1}>
                          {p.descripcion}
                        </Text>
                      )}
                    </View>
                    {p.disponible ? <Text style={[texto.cuerpo, numeros, { color: color.tinta900 }]}>{formatearPrecio(p.precio_centavos)}</Text> : <Insignia texto="Agotado" />}
                  </Pressable>
                ))}
              </Tarjeta>
            );
          })}
        </View>
      )}

      {/* Con un pedido en curso o una búsqueda, el anuncio solo estorba. */}
      {!enCurso && !buscandoProductos && (
        <View style={s.banner}>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={s.bannerTitulo}>Pide, paga y míralo llegar</Text>
            <Text style={s.bannerTexto}>Sigue a tu repartidor en el mapa, en vivo.</Text>
          </View>
          <Text style={{ fontSize: 48 }} aria-hidden>
            🛵
          </Text>
        </View>
      )}

      {/* Si se encontraron productos pero ningún comercio por su nombre, la lista vacía de comercios no aporta nada. */}
      {!(buscandoProductos && grupos.length > 0 && visibles.length === 0) && (
        <View style={e.entre}>
          <Text style={texto.tituloLg}>Comercios en Managua</Text>
          {comercios && <Text style={texto.pequeno}>{visibles.length}</Text>}
        </View>
      )}

      {error && <Mensaje texto={error} />}
      {comercios === null && !error && [0, 1].map((i) => <View key={i} style={s.esqueleto} />)}
      {comercios?.length === 0 && <Text style={texto.pequeno}>Todavía no hay comercios.</Text>}
      {comercios && comercios.length > 0 && visibles.length === 0 && !(buscandoProductos && grupos.length > 0) && <Text style={texto.pequeno}>Ningún comercio coincide con “{busqueda}”.</Text>}

      {visibles.map((c) => {
        const apertura = horarios ? estadoDeApertura(horarios.get(c.id)) : null;
        return (
          <Pressable
            key={c.id}
            onPress={() => alElegirComercio({ ...c, foto: fotos.get(c.id) ?? null, ...(estrellas ? { calificacion: estrellas.get(c.id) ? { comercio_id: c.id, ...estrellas.get(c.id)! } : null } : {}) })}
            accessibilityRole="button"
            aria-label={`Ver el menú de ${c.nombre}${apertura ? ` (${apertura.texto})` : ''}`}
            style={({ pressed }) => [s.comercio, apertura?.abierto === false && { opacity: 0.7 }, pressed && { transform: [{ scale: 0.99 }], opacity: 0.95 }]}
          >
            <View style={[s.portada, { backgroundColor: tonoDe(c.nombre) }]}>
              <ImagenConRespaldo uri={fuenteDeFoto(fotos.get(c.id), 400)} estilo={StyleSheet.absoluteFill} respaldo={<Text style={{ fontSize: 56 }}>{iconoComercio(c.nombre)}</Text>} />
              {apertura && (
                <View style={s.insigniaPortada}>
                  <InsigniaApertura apertura={apertura} />
                </View>
              )}
            </View>
            <View style={{ padding: espacio.lg, gap: 4 }}>
              <View style={e.entre}>
                <Text style={[texto.tituloMd, { flex: 1 }]}>{c.nombre}</Text>
                {estrellas && <Insignia texto={textoPromedio(estrellas.get(c.id))} tono={estrellas.get(c.id) ? 'aviso' : 'neutro'} />}
              </View>
              <View style={[e.fila, { gap: 6 }]}>
                <Icono nombre="bicycle" tamano={16} tinta={color.tinta500} />
                <Text style={[texto.pequeno, { flex: 1 }]} numberOfLines={1}>
                  Delivery en Managua · Pago con tarjeta
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </Pantalla>
  );
}

/** "Tu pedido va en camino": un toque y se abre el seguimiento (o el pago, si todavía falta pagar). */
function EnCurso({ pedido, comercio, alTocar }: { pedido: Pedido; comercio?: string; alTocar: () => void }) {
  const estado = etiquetaEstado(pedido);
  return (
    <Pressable onPress={alTocar} accessibilityRole="button" aria-label={`Seguir tu pedido: ${estado.texto}`} style={({ pressed }) => [s.enCurso, pressed && { opacity: 0.9 }]}>
      <IconoEnCirculo nombre={pedido.estado === 'EN_CAMINO' ? 'bicycle' : pedido.estado === 'PENDIENTE_PAGO' ? 'card' : 'time'} fondo={color.marca500} tinta={color.blanco} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.enCursoSobre}>Tu pedido{comercio ? ` · ${comercio}` : ''}</Text>
        <Text style={s.bannerTitulo}>{estado.texto}</Text>
        <Text style={s.bannerTexto} numberOfLines={1}>
          {resumenDeItems(pedido)}
        </Text>
      </View>
      <Icono nombre="chevron-forward" tamano={22} tinta={color.blanco} />
    </Pressable>
  );
}

// ───────────────────────── Menú y carrito ─────────────────────────

export function Menu({
  usuario,
  api,
  libreta,
  comercio,
  repetir,
  destacado,
  alPedir,
  alVolver,
  alVencer,
}: {
  usuario: Usuario;
  api: Api;
  libreta: Libreta;
  comercio: Comercio;
  /** "Volver a pedir" (Fase 13): el carrito arranca con lo de este pedido, ajustado al menú de hoy. */
  repetir?: Pedido;
  /** (Fase 17) El producto que el cliente eligió en la búsqueda: se muestra arriba, resaltado. */
  destacado?: string;
  alPedir: (pedidoId: string) => void;
  alVolver: () => void;
  alVencer: () => void;
}) {
  const [productos, setProductos] = useState<ProductoMenu[] | null>(null);
  const [carrito, setCarrito] = useState(() => carritoVacio(comercio.id));
  const [paso, setPaso] = useState<'menu' | 'carrito' | 'direcciones'>('menu');
  const destino = libreta.elegida;
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  /** `undefined` mientras carga o si no se pudo leer (el backend igual rechaza los pedidos a un comercio cerrado). */
  const [apertura, setApertura] = useState<Apertura | undefined>(undefined);
  const [cotizacion, setCotizacion] = useState<{ estado: 'cargando' } | { estado: 'lista'; c: CotizacionEnvio } | { estado: 'error'; mensaje: string }>({ estado: 'cargando' });
  // (Fase 22) El cupón: lo que escribe el cliente y lo que respondió POST /cupones/validar.
  const [codigo, setCodigo] = useState('');
  const [cupon, setCupon] = useState<CuponAplicado | null>(null);
  const [errorCupon, setErrorCupon] = useState<string | null>(null);
  const [validandoCupon, setValidandoCupon] = useState(false);
  const margen = useMargenes();
  /** Al bajar por el menú, la foto se va y aparece una cabecera fija con el nombre: el menú nunca pasa por debajo de la hora. */
  const [compacta, setCompacta] = useState(false);
  // En el carrito, el "atrás" de Android vuelve al menú, no al inicio; y desde las direcciones, al carrito.
  useAtras(paso === 'menu' ? null : () => setPaso(paso === 'direcciones' ? 'carrito' : 'menu'));

  useEffect(() => {
    api
      .horarios()
      .then((lista) => setApertura(estadoDeApertura(lista.find((h) => h.comercio_id === comercio.id)?.semana)))
      .catch(() => setApertura(undefined));
  }, [api, comercio.id]);

  /** Pide la cotización del envío a la dirección elegida. Despacho la firma; vence en 10 minutos. */
  async function cotizar(a: { lat: number; lng: number }): Promise<CotizacionEnvio> {
    const c = await api.cotizarEnvio(comercio.id, { lat: a.lat, lng: a.lng });
    setCotizacion({ estado: 'lista', c });
    return c;
  }

  // Cada vez que se abre el carrito o se cambia de dirección, se vuelve a cotizar.
  useEffect(() => {
    if (paso !== 'carrito' || !destino) return;
    let vigente = true;
    setCotizacion({ estado: 'cargando' });
    api
      .cotizarEnvio(comercio.id, { lat: destino.lat, lng: destino.lng })
      .then((c) => vigente && setCotizacion({ estado: 'lista', c }))
      .catch((err) => {
        if (!vigente) return;
        if (err instanceof SesionVencida) return alVencer();
        setCotizacion({ estado: 'error', mensaje: err instanceof ErrorApi ? err.message : 'No se pudo calcular el envío.' });
      });
    return () => {
      vigente = false;
    };
  }, [api, comercio.id, paso, destino?.lat, destino?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api
      .menu(comercio.id)
      .then((menu) => {
        setProductos(menu);
        if (!repetir) return;
        const armado = carritoParaRepetir(repetir, menu);
        setCarrito(armado.carrito);
        setAvisos(armado.avisos);
        if (unidades(armado.carrito) > 0) setPaso('carrito');
      })
      .catch(() => setError('No se pudo cargar el menú.'));
  }, [api, comercio.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si el carrito queda vacío, se vuelve al menú.
  useEffect(() => {
    if (unidades(carrito) === 0) setPaso('menu');
  }, [carrito]);

  async function aplicarCupon(texto = codigo) {
    const normalizado = normalizarCodigo(texto);
    if (!codigoValido(normalizado)) return setErrorCupon('El código tiene de 4 a 20 letras, números o guiones.');
    const subtotal = totalCentavos(carrito);
    setValidandoCupon(true);
    setErrorCupon(null);
    try {
      const r = await api.validarCupon(normalizado, comercio.id, subtotal);
      setCupon({ ...r, subtotal_centavos: subtotal });
      setCodigo(r.codigo);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setCupon(null);
      setErrorCupon(err instanceof ErrorApi ? err.message : 'No se pudo revisar el cupón.');
    } finally {
      setValidandoCupon(false);
    }
  }

  function quitarCupon() {
    setCupon(null);
    setCodigo('');
    setErrorCupon(null);
  }

  // Si el carrito cambia con un cupón puesto, se vuelve a validar: el descuento (o el mínimo) depende del subtotal.
  const subtotalActual = totalCentavos(carrito);
  useEffect(() => {
    if (cupon && !cuponParaElCarrito(cupon, subtotalActual) && unidades(carrito) > 0) void aplicarCupon(cupon.codigo);
  }, [subtotalActual]); // eslint-disable-line react-hooks/exhaustive-deps

  async function pedir() {
    if (!destino) return setPaso('direcciones');
    setEnviando(true);
    setError(null);
    const crear = (c: CotizacionEnvio) =>
      api.crearPedido({
        cliente_id: usuario.id,
        comercio_id: comercio.id,
        moneda: carrito.lineas[0].producto.moneda,
        items: itemsDelPedido(carrito),
        direccion_entrega: aDireccionDeEntrega(destino),
        cotizacion_envio: c.cotizacion,
        ...(cuponVigente ? { codigo_cupon: cuponVigente.codigo } : {}),
      });
    try {
      // Una cotización vieja (más de ~10 min con el carrito abierto) se renueva antes de mandar el pedido.
      const actual = cotizacion.estado === 'lista' && cotizacionVigente(cotizacion.c) ? cotizacion.c : await cotizar(destino);
      let pedido: Pedido;
      try {
        pedido = await crear(actual);
      } catch (err) {
        // Venció justo en el camino: se pide otra y se reintenta una sola vez.
        if (!(err instanceof ErrorApi && err.titulo === 'Cotización vencida')) throw err;
        pedido = await crear(await cotizar(destino));
      }
      alPedir(pedido.id);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      // El cupón se agotó (o venció) entre la vista previa y el pedido: se saca y el cliente decide si pide igual.
      if (err instanceof ErrorApi && err.titulo === 'Cupón inválido') {
        setCupon(null);
        setErrorCupon(err.message);
        setError('No hicimos tu pedido: revisa el cupón y vuelve a intentar.');
      } else {
        setError(err instanceof ErrorApi ? err.message : 'No se pudo conectar con el servidor.');
      }
      setEnviando(false);
    }
  }

  const sumar = (p: ProductoMenu) => setCarrito((c) => agregar(c, p));
  const restar = (p: ProductoMenu) => setCarrito((c) => quitar(c, p.id));
  const total = formatearPrecio(totalCentavos(carrito));
  const envio = destino && cotizacion.estado === 'lista' ? cotizacion.c : null;
  const cuponVigente = cuponParaElCarrito(cupon, subtotalActual);
  const totalConEnvio = formatearPrecio(totalConDescuento(subtotalActual, cuponVigente?.descuento_centavos ?? 0, envio?.costo_envio_centavos ?? 0));
  const cerrado = apertura?.abierto === false;
  const lista = separarDestacado(productos ?? [], destacado);

  if (paso === 'direcciones') return <Direcciones libreta={libreta} alVolver={() => setPaso('carrito')} alListo={() => setPaso('carrito')} />;

  if (paso === 'carrito') {
    return (
      <Pantalla
        titulo="Tu pedido"
        subtitulo={comercio.nombre}
        alVolver={() => setPaso('menu')}
        etiquetaVolver="Volver al menú"
        pie={
          <Boton
            texto={enviando ? 'Enviando…' : cerrado ? 'Cerrado ahora' : !destino ? 'Elige la dirección' : envio ? `Hacer pedido · ${totalConEnvio}` : 'Calculando el envío…'}
            alTocar={pedir}
            deshabilitado={enviando || cerrado || (destino !== null && !envio)}
          />
        }
      >
        {avisos.length > 0 && <Mensaje texto={`Ajustamos tu pedido al menú de hoy: ${avisos.join(' ')}`} tono="aviso" />}
        {cerrado && <Mensaje texto={`${comercio.nombre} está cerrado ahora (${apertura.texto.replace(/^Cerrado · /, '')}). Tu carrito te espera.`} tono="aviso" />}

        <Tarjeta>
          {carrito.lineas.map(({ producto: p, cantidad }) => (
            <View key={p.id} style={e.fila}>
              <Ficha nombre={p.nombre} tamano={44} foto={p.foto} />
              <View style={{ flex: 1 }}>
                <Text style={[texto.cuerpo, { fontWeight: '600', color: color.tinta900 }]}>{p.nombre}</Text>
                <Text style={[texto.pequeno, numeros]}>{formatearPrecio(p.precio_centavos * cantidad)}</Text>
              </View>
              <Contador producto={p} carrito={carrito} alSumar={sumar} alRestar={restar} />
            </View>
          ))}
        </Tarjeta>

        <Text style={texto.tituloMd}>¿A dónde lo llevamos?</Text>
        <Pressable
          onPress={() => setPaso('direcciones')}
          accessibilityRole="button"
          aria-label={destino ? `Entregar en ${destino.nombre}, ${destino.calle}. Cambiar` : 'Agregar una dirección'}
          style={({ pressed }) => [s.opcion, !destino && s.opcionActiva, pressed && { opacity: 0.75 }]}
        >
          <Icono nombre={destino ? 'location' : 'add-circle'} tamano={24} tinta={color.marca500} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[texto.cuerpo, { color: color.tinta900, fontWeight: '700' }]}>{destino ? `${destino.nombre} · ${destino.calle}` : 'Agrega tu dirección'}</Text>
            <Text style={texto.pequeno}>{destino ? (destino.referencia ?? 'Sin indicaciones para llegar') : 'Marca tu puerta en el mapa'}</Text>
          </View>
          {destino ? <Text style={{ color: color.marca700, fontWeight: '700' }}>Cambiar</Text> : <Icono nombre="chevron-forward" tamano={18} tinta={color.tinta500} />}
        </Pressable>

        <Tarjeta>
          <Text style={texto.micro}>¿Tienes un cupón?</Text>
          {cuponVigente ? (
            <View style={e.entre}>
              <View style={{ flex: 1 }}>
                <Text style={[texto.cuerpo, { fontWeight: '700', color: color.exito500 }]}>✓ {cuponVigente.codigo}</Text>
                <Text style={texto.pequeno}>{cuponVigente.descripcion}</Text>
              </View>
              <Boton texto="Quitar" alTocar={quitarCupon} variante="secundario" chico />
            </View>
          ) : (
            <View style={[e.fila, { alignItems: 'flex-end' }]}>
              <View style={{ flex: 1 }}>
                <Campo
                  value={codigo}
                  onChangeText={(t) => {
                    setCodigo(t);
                    setErrorCupon(null);
                  }}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={20}
                  placeholder="ej. BIENVENIDA"
                  accessibilityLabel="Código del cupón"
                  onSubmitEditing={() => void aplicarCupon()}
                />
              </View>
              <Boton texto={validandoCupon ? 'Revisando…' : 'Aplicar'} alTocar={() => void aplicarCupon()} deshabilitado={validandoCupon || codigo.trim() === ''} variante="secundario" chico />
            </View>
          )}
          {errorCupon && <Mensaje texto={errorCupon} tono="aviso" />}
        </Tarjeta>

        <Tarjeta>
          <Text style={texto.micro}>Resumen</Text>
          <View style={e.entre}>
            <Text style={texto.cuerpo}>Productos ({unidades(carrito)})</Text>
            <Text style={[texto.cuerpo, numeros]}>{total}</Text>
          </View>
          {cuponVigente && cuponVigente.descuento_centavos > 0 && (
            <View style={e.entre}>
              <Text style={[texto.cuerpo, { color: color.exito500 }]}>Descuento · {cuponVigente.codigo}</Text>
              <Text style={[texto.cuerpo, numeros, { color: color.exito500 }]}>−{formatearPrecio(Math.min(cuponVigente.descuento_centavos, subtotalActual))}</Text>
            </View>
          )}
          <View style={e.entre}>
            <Text style={texto.cuerpo}>Envío{envio ? ` · ${(envio.distancia_m / 1000).toFixed(1)} km` : ''}</Text>
            <Text style={[texto.cuerpo, numeros]}>{envio ? formatearPrecio(envio.costo_envio_centavos) : destino && cotizacion.estado === 'cargando' ? 'Calculando…' : '—'}</Text>
          </View>
          <View style={[e.entre, s.totalFila]}>
            <Text style={texto.tituloMd}>Total</Text>
            <Text style={[texto.tituloMd, numeros]}>{envio ? totalConEnvio : '…'}</Text>
          </View>
          {destino && cotizacion.estado === 'error' && <Mensaje texto={cotizacion.mensaje} />}
          <Text style={texto.pequeno}>
            El envío se calcula por la distancia de ruta y se respeta por 10 minutos. Pagas con tarjeta en el siguiente paso, cuando el comercio confirme que tiene todo.
          </Text>
        </Tarjeta>
        {error && <Mensaje texto={error} />}
      </Pantalla>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.fondo }}>
      <StatusBar style={compacta || !comercio.foto ? 'dark' : 'light'} />
      <ScrollView
        style={{ flex: 1 }}
        scrollEventThrottle={32}
        onScroll={(ev) => setCompacta(ev.nativeEvent.contentOffset.y > ALTO_PORTADA - 60)}
        contentContainerStyle={{ gap: espacio.lg, paddingBottom: espacio.xxl + (unidades(carrito) > 0 ? 0 : margen.bottom) }}
      >
        <View style={[s.cabeceraMenu, { height: ALTO_PORTADA + margen.top, backgroundColor: tonoDe(comercio.nombre) }]}>
          <ImagenConRespaldo
            uri={fuenteDeFoto(comercio.foto, 400)}
            estilo={StyleSheet.absoluteFill}
            respaldo={
              <Text style={{ fontSize: 72 }} aria-hidden>
                {iconoComercio(comercio.nombre)}
              </Text>
            }
          />
          {/* Oscurece la foto detrás de la hora y la batería para que se lean. */}
          {comercio.foto && <View style={[s.velo, { height: margen.top }]} />}
          <View style={[s.volverFlotante, { top: margen.top + espacio.sm }]}>
            <BotonIcono icono="arrow-back" etiqueta="Volver a los comercios" alTocar={alVolver} flotante />
          </View>
        </View>
        <View style={s.cuerpoMenu}>
          <View style={s.tarjetaComercio}>
            <Text style={texto.tituloLg}>{comercio.nombre}</Text>
            <View style={[e.fila, { flexWrap: 'wrap', gap: espacio.sm }]}>
              {apertura && <InsigniaApertura apertura={apertura} />}
              {comercio.calificacion !== undefined && <Insignia texto={textoPromedio(comercio.calificacion)} tono={comercio.calificacion ? 'aviso' : 'neutro'} />}
              <Insignia texto="Delivery en Managua" />
              <Insignia texto="Pago con tarjeta" />
            </View>
          </View>
          {cerrado && <Mensaje texto="Puedes ver el menú y armar tu pedido, pero ahora no recibe pedidos." tono="aviso" />}

          <Text style={texto.tituloMd}>Menú</Text>
          {avisos.length > 0 && unidades(carrito) === 0 && <Mensaje texto={`No pudimos repetir tu pedido: ${avisos.join(' ')}`} tono="aviso" />}
          {error && <Mensaje texto={error} />}
          {productos === null && !error && [0, 1, 2].map((i) => <View key={i} style={[s.esqueleto, { height: 84 }]} />)}
          {productos?.length === 0 && <Text style={texto.pequeno}>Este comercio todavía no cargó productos.</Text>}
          {lista.destacado && (
            <View style={{ gap: espacio.sm }} aria-label="Lo que buscaste">
              <Text style={[texto.micro, { color: color.marca600 }]}>LO QUE BUSCASTE</Text>
              <ProductoDelMenu producto={lista.destacado} carrito={carrito} alSumar={sumar} alRestar={restar} resaltado />
            </View>
          )}
          {lista.resto.map((p) => (
            <ProductoDelMenu key={p.id} producto={p} carrito={carrito} alSumar={sumar} alRestar={restar} />
          ))}
        </View>
      </ScrollView>

      {compacta && (
        <View style={[s.cabeceraCompacta, { paddingTop: margen.top }]}>
          <View style={s.cabeceraCompactaFila}>
            <BotonIcono icono="arrow-back" etiqueta="Volver a los comercios" alTocar={alVolver} />
            <Text style={[texto.tituloMd, { flex: 1 }]} numberOfLines={1}>
              {comercio.nombre}
            </Text>
          </View>
        </View>
      )}

      {unidades(carrito) > 0 && (
        <Pie>
          <Pressable onPress={() => setPaso('carrito')} accessibilityRole="button" style={({ pressed }) => [s.botonCarrito, pressed && { backgroundColor: color.marca600 }]}>
            <View style={s.contadorCarrito}>
              <Text style={{ color: color.marca600, fontWeight: '800' }}>{unidades(carrito)}</Text>
            </View>
            <Text style={s.botonCarritoTexto}>Ver mi pedido</Text>
            <Text style={[s.botonCarritoTexto, numeros, { flex: 0 }]}>{total}</Text>
          </Pressable>
        </Pie>
      )}
    </View>
  );
}

/** Un producto del menú: nombre, precio, cuánto queda, y los botones para sumarlo o quitarlo del carrito. */
function ProductoDelMenu({
  producto: p,
  carrito,
  alSumar,
  alRestar,
  resaltado = false,
}: {
  producto: ProductoMenu;
  carrito: Carrito;
  alSumar: (p: ProductoMenu) => void;
  alRestar: (p: ProductoMenu) => void;
  resaltado?: boolean;
}) {
  return (
    <View style={[s.producto, resaltado && s.productoResaltado, !p.disponible && { opacity: 0.55 }]}>
      <Ficha nombre={p.nombre} tamano={64} foto={p.foto} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[texto.cuerpo, { fontWeight: '700', color: color.tinta900 }]}>{p.nombre}</Text>
        <Text style={[texto.cuerpo, numeros, { color: color.tinta900 }]}>{formatearPrecio(p.precio_centavos)}</Text>
        {!p.disponible ? (
          <Insignia texto="Agotado" />
        ) : p.stock <= 5 ? (
          <Text style={[texto.pequeno, { color: color.aviso500 }]}>¡Quedan {p.stock}!</Text>
        ) : null}
      </View>
      <Contador producto={p} carrito={carrito} alSumar={alSumar} alRestar={alRestar} />
    </View>
  );
}

/** "Abierto · cierra a las 22:00" en verde, o "Cerrado · abre mañana a las 08:00" en gris. */
function InsigniaApertura({ apertura }: { apertura: Apertura }) {
  return <Insignia texto={apertura.texto} tono={apertura.abierto ? 'exito' : 'neutro'} punto />;
}

/** "+" solo, o "− 2 +" cuando ya hay en el carrito. */
function Contador({ producto: p, carrito, alSumar, alRestar }: { producto: ProductoMenu; carrito: Carrito; alSumar: (p: ProductoMenu) => void; alRestar: (p: ProductoMenu) => void }) {
  const cantidad = cantidadDe(carrito, p.id);
  const sinMas = !p.disponible || cantidad >= p.stock;
  if (cantidad === 0) {
    return (
      <Pressable
        onPress={() => alSumar(p)}
        disabled={sinMas}
        accessibilityRole="button"
        aria-label={`Sumar un ${p.nombre}`}
        style={({ pressed }) => [s.agregar, pressed && { backgroundColor: color.marca600 }, sinMas && { backgroundColor: color.tinta300 }]}
      >
        <Icono nombre="add" tamano={26} tinta={color.blanco} />
      </Pressable>
    );
  }
  return (
    <View style={s.contador}>
      <BotonRedondo icono="remove" etiqueta={`Quitar un ${p.nombre}`} alTocar={() => alRestar(p)} tamano={32} claro />
      <Text style={[texto.tituloMd, numeros, { minWidth: 22, textAlign: 'center' }]} accessibilityLabel={`Cantidad de ${p.nombre}`}>
        {cantidad}
      </Text>
      <BotonRedondo icono="add" etiqueta={`Sumar un ${p.nombre}`} alTocar={() => alSumar(p)} deshabilitado={sinMas} tamano={32} claro />
    </View>
  );
}

// ───────────────────────── El pedido mientras corre la saga ─────────────────────────

/**
 * Sigue al pedido mientras la saga avanza: reservando → pagar → (confirmado) seguimiento, o cancelado.
 * El estado lo manda siempre el servidor; acá solo se pregunta cada segundo.
 */
export function PedidoEnCurso({
  api,
  pedidoId,
  alConfirmado,
  alVolver,
  alVencer,
}: {
  api: Api;
  pedidoId: string;
  alConfirmado: () => void;
  alVolver: () => void;
  alVencer: () => void;
}) {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresco, setRefresco] = useState(0);

  useEffect(() => {
    let activo = true;
    const mirar = () =>
      api
        .pedido(pedidoId)
        .then((p) => {
          if (!activo) return;
          setPedido(p);
          setError(null);
        })
        .catch((err) => {
          if (!activo) return;
          if (err instanceof SesionVencida) alVencer();
          else if (err instanceof ErrorApi && err.status === 404) setError('No encontramos ese pedido entre los tuyos.');
          else setError('Sin conexión. Reintentando…');
        });
    mirar();
    const timer = setInterval(mirar, INTERVALO_SAGA_MS);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [api, pedidoId, refresco]); // eslint-disable-line react-hooks/exhaustive-deps

  const pantalla = pedido ? pantallaDelPedido(pedido.estado) : null;

  // Confirmado: despacho se entera por un evento (~1 s después). Se pasa al mapa cuando ya hay seguimiento.
  useEffect(() => {
    if (pantalla !== 'seguimiento') return;
    let activo = true;
    const probar = () =>
      api
        .seguimiento(pedidoId)
        .then(() => activo && alConfirmado())
        .catch((err) => {
          if (err instanceof SesionVencida) return alVencer();
          if (activo) timer = setTimeout(probar, INTERVALO_SAGA_MS);
        });
    let timer = setTimeout(probar, 0);
    return () => {
      activo = false;
      clearTimeout(timer);
    };
  }, [pantalla]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Pantalla titulo="Tu pedido" subtitulo={`#${pedidoId.slice(0, 8)}`} alVolver={alVolver} derecha={pedido && <Text style={[texto.tituloMd, numeros]}>{formatearPrecio(pedido.total_centavos)}</Text>}>
      {pedido && pantalla !== 'cancelado' && <Progreso paso={pasoDelPedido(pedido.estado)} />}

      {error && <Mensaje texto={error} tono="aviso" />}
      {!pedido && !error && <View style={[s.esqueleto, { height: 160 }]} />}

      {pantalla === 'reservando' && (
        <Estado icono="hourglass-outline" titulo="Reservando tus productos…" texto="El comercio está apartando lo que pediste. Tarda unos segundos." tono={color.info50} tinta={color.info500} />
      )}

      {pantalla === 'pagar' && pedido && (
        <Pagar api={api} pedido={pedido} alPagoAprobado={() => setRefresco((n) => n + 1)} alCancelado={setPedido} alVencer={alVencer} />
      )}

      {pantalla === 'seguimiento' && (
        <Estado icono="checkmark" titulo="¡Pedido confirmado!" texto="Pago aprobado. Le avisamos al comercio para que lo acepte…" tono={color.exito50} tinta={color.exito500} />
      )}

      {pantalla === 'cancelado' && pedido && (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <IconoEnCirculo nombre="close" fondo={color.peligro50} tinta={color.peligro500} tamano={76} />
          <Text style={texto.tituloLg}>Pedido cancelado</Text>
          <Text style={[texto.cuerpo, { textAlign: 'center' }]}>{textoMotivo(pedido.motivo_cancelacion)}</Text>
          <Boton texto="Volver a los comercios" alTocar={alVolver} estilo={{ alignSelf: 'stretch', marginTop: espacio.sm }} />
        </Tarjeta>
      )}
    </Pantalla>
  );
}

/** La barra de etapas: Reserva → Pago → Cocina → En camino. */
function Progreso({ paso }: { paso: number }) {
  return (
    <View style={s.progreso} accessibilityLabel={`Etapa ${paso + 1} de ${PASOS_DEL_PEDIDO.length}: ${PASOS_DEL_PEDIDO[paso]}`}>
      {PASOS_DEL_PEDIDO.map((nombre, i) => {
        const hecho = i < paso;
        const actual = i === paso;
        return (
          <View key={nombre} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
            <View style={s.progresoLinea}>
              <View style={[s.tramo, { backgroundColor: i === 0 ? 'transparent' : i <= paso ? color.marca500 : color.tinta200 }]} />
              <View style={[s.punto, hecho && s.puntoHecho, actual && s.puntoActual]}>
                <Text style={{ color: hecho || actual ? color.blanco : color.tinta500, fontWeight: '800', fontSize: 12 }}>{hecho ? '✓' : i + 1}</Text>
              </View>
              <View style={[s.tramo, { backgroundColor: i === PASOS_DEL_PEDIDO.length - 1 ? 'transparent' : i < paso ? color.marca500 : color.tinta200 }]} />
            </View>
            <Text style={[texto.pequeno, { fontSize: 12 }, actual && { color: color.tinta900, fontWeight: '700' }]}>{nombre}</Text>
          </View>
        );
      })}
    </View>
  );
}

function Estado({ icono, titulo, texto: detalle, tono, tinta }: { icono: NombreIcono; titulo: string; texto: string; tono: string; tinta: string }) {
  return (
    <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
      <IconoEnCirculo nombre={icono} fondo={tono} tinta={tinta} tamano={76} />
      <Text style={[texto.tituloLg, { textAlign: 'center' }]}>{titulo}</Text>
      <Text style={[texto.cuerpo, { textAlign: 'center', maxWidth: 320 }]}>{detalle}</Text>
    </Tarjeta>
  );
}

function Pagar({
  api,
  pedido,
  alPagoAprobado,
  alCancelado,
  alVencer,
}: {
  api: Api;
  pedido: Pedido;
  alPagoAprobado: () => void;
  alCancelado: (p: Pedido) => void;
  alVencer: () => void;
}) {
  const [tarjeta, setTarjeta] = useState<string>(TARJETAS_DE_PRUEBA[0].token);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Pago | null>(null);
  const [error, setError] = useState<string | null>(null);
  const intento = useRef(new IntentoDePago()).current;
  const minutos = useMinutosRestantes(pedido.vence_pago_en);

  async function pagar() {
    setEnviando(true);
    setError(null);
    try {
      const pago = await api.pagar(pedido.id, tarjeta, intento.clavePara(tarjeta));
      intento.terminado(); // respuesta final: el próximo toque es otro intento
      setResultado(pago);
      if (pago.estado === 'APROBADO') alPagoAprobado();
    } catch (err) {
      // Sin respuesta final (red, 409 "en curso", 502): la clave se guarda y el reintento no cobra dos veces.
      if (err instanceof SesionVencida) return alVencer();
      setError(err instanceof ErrorApi ? err.message : 'No se pudo conectar. Toca "Pagar" de nuevo: no se te cobrará dos veces.');
    } finally {
      setEnviando(false);
    }
  }

  async function cancelar() {
    setEnviando(true);
    setError(null);
    try {
      alCancelado(await api.cancelar(pedido.id));
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setError(err instanceof ErrorApi ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setEnviando(false);
    }
  }

  if (resultado?.estado === 'APROBADO') {
    return <Estado icono="checkmark" titulo="Pago aprobado" texto="Confirmando el pedido con la cocina…" tono={color.exito50} tinta={color.exito500} />;
  }

  return (
    <View style={{ gap: espacio.lg }}>
      <Tarjeta>
        <View style={e.entre}>
          <Text style={texto.tituloMd}>Paga tu pedido</Text>
          {minutos !== null && <Insignia texto={`${minutos} min para pagar`} tono={minutos <= 3 ? 'peligro' : 'aviso'} />}
        </View>
        <Text style={texto.pequeno}>Tus productos ya están reservados. Si no pagas a tiempo, vuelven al menú.</Text>
        <View style={[e.entre, s.totalFila]}>
          <Text style={texto.cuerpo}>Total a pagar</Text>
          <Text style={[texto.tituloXl, numeros]}>{formatearPrecio(pedido.total_centavos)}</Text>
        </View>
      </Tarjeta>

      {resultado?.estado === 'RECHAZADO' && <Mensaje texto={`${textoRechazo(resultado.motivo_rechazo)} Prueba con otra tarjeta o cancela el pedido.`} tono="aviso" />}

      <Text style={texto.tituloMd}>Elige una tarjeta</Text>
      <View style={{ gap: espacio.sm }}>
        {TARJETAS_DE_PRUEBA.map((t) => {
          const activa = t.token === tarjeta;
          return (
            <Pressable
              key={t.token}
              onPress={() => setTarjeta(t.token)}
              accessibilityRole="radio"
              accessibilityState={{ selected: activa }}
              aria-label={t.etiqueta}
              style={[s.opcion, activa && s.opcionActiva]}
            >
              <View style={[s.marcaTarjeta, { backgroundColor: t.marca === 'VISA' ? '#1A1F71' : '#252525' }]}>
                <Text style={s.marcaTarjetaTexto}>{t.marca}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[texto.cuerpo, numeros, { color: color.tinta900, fontWeight: '700' }]}>•••• {t.ultimos4}</Text>
                <Text style={texto.pequeno}>Tarjeta de prueba · {t.resultado}</Text>
              </View>
              <View style={[s.radio, activa && s.radioActivo]} />
            </Pressable>
          );
        })}
      </View>

      {error && <Mensaje texto={error} />}
      <Boton texto={enviando ? 'Procesando…' : `Pagar ${formatearPrecio(pedido.total_centavos)}`} alTocar={pagar} deshabilitado={enviando} />
      <Boton texto="Cancelar pedido" alTocar={cancelar} deshabilitado={enviando} variante="fantasma" />
      <View style={[e.fila, { gap: espacio.sm, justifyContent: 'center' }]}>
        <Icono nombre="lock-closed" tamano={14} tinta={color.tinta500} />
        <Text style={[texto.pequeno, { flexShrink: 1 }]}>La app nunca ve el número de tu tarjeta: la pasarela le da un token.</Text>
      </View>
    </View>
  );
}

function useMinutosRestantes(venceEn: string): number | null {
  const calcular = () => Math.max(0, Math.ceil((new Date(venceEn).getTime() - Date.now()) / 60_000));
  const [minutos, setMinutos] = useState<number | null>(() => (Number.isNaN(new Date(venceEn).getTime()) ? null : calcular()));
  useEffect(() => {
    if (minutos === null) return;
    const t = setInterval(() => setMinutos(calcular()), 15_000);
    return () => clearInterval(t);
  }, [venceEn]); // eslint-disable-line react-hooks/exhaustive-deps
  return minutos;
}

export const useApi = (sesion: ManejoDeSesion | string) => useMemo(() => crearApi(sesion), [sesion]);

/** Alto de la foto del comercio, sin contar la barra de estado. */
const ALTO_PORTADA = 180;

const s = StyleSheet.create({
  buscador: { flexDirection: 'row', alignItems: 'center', gap: espacio.sm, backgroundColor: color.blanco, borderRadius: radio.full, borderWidth: 1, borderColor: color.tinta200, paddingHorizontal: espacio.lg, minHeight: 50, ...sombra.sm },
  buscadorTexto: { flex: 1, fontSize: 16, color: color.tinta900, paddingVertical: espacio.md },
  enCurso: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, backgroundColor: color.tinta900, borderRadius: radio.lg, padding: espacio.lg, ...sombra.md },
  enCursoSobre: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '600' },
  velo: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: 'rgba(21,23,28,0.45)' },
  cuerpoMenu: { paddingHorizontal: espacio.lg, gap: espacio.lg, maxWidth: 560, width: '100%', alignSelf: 'center' },
  cabeceraCompacta: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: color.blanco, borderBottomWidth: 1, borderBottomColor: color.tinta200 },
  cabeceraCompactaFila: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, minHeight: 60, paddingHorizontal: espacio.lg, maxWidth: 560, width: '100%', alignSelf: 'center' },
  avatar: { width: 44, height: 44, borderRadius: radio.full, alignItems: 'center', justifyContent: 'center' },
  avatarTexto: { fontWeight: '800', color: color.tinta900 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, backgroundColor: color.tinta900, borderRadius: radio.lg, padding: espacio.xl, overflow: 'hidden' },
  bannerTitulo: { color: color.blanco, fontSize: 18, fontWeight: '800' },
  bannerTexto: { color: 'rgba(255,255,255,0.7)', fontSize: 13, lineHeight: 18 },
  esqueleto: { height: 200, borderRadius: radio.lg, backgroundColor: color.tinta100 },
  comercio: { backgroundColor: color.blanco, borderRadius: radio.lg, overflow: 'hidden', borderWidth: 1, borderColor: color.tinta200, ...sombra.sm },
  portada: { height: 150, alignItems: 'center', justifyContent: 'center' },
  iconoCirculo: { width: 44, height: 44, borderRadius: radio.full, backgroundColor: color.marca50, alignItems: 'center', justifyContent: 'center' },
  cabeceraMenu: { alignItems: 'center', justifyContent: 'center' },
  insigniaPortada: { position: 'absolute', left: espacio.md, top: espacio.md },
  volverFlotante: { position: 'absolute', left: espacio.lg, zIndex: 1 },
  tarjetaComercio: {
    backgroundColor: color.blanco,
    borderRadius: radio.lg,
    padding: espacio.lg,
    gap: espacio.sm,
    marginTop: -36,
    borderWidth: 1,
    borderColor: color.tinta200,
    ...sombra.md,
  },
  // Fase 17: el producto elegido en la búsqueda, arriba del menú.
  productoResaltado: { borderColor: color.marca500, borderWidth: 2, backgroundColor: color.marca50 },
  encontrado: { paddingVertical: espacio.sm, borderRadius: radio.md },
  producto: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: espacio.md,
    backgroundColor: color.blanco,
    borderRadius: radio.lg,
    padding: espacio.md,
    borderWidth: 1,
    borderColor: color.tinta200,
  },
  agregar: { width: 44, height: 44, borderRadius: radio.full, backgroundColor: color.marca500, alignItems: 'center', justifyContent: 'center', ...sombra.sm },
  contador: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: color.tinta100, borderRadius: radio.full, padding: 4 },
  botonCarrito: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: espacio.md,
    backgroundColor: color.marca500,
    borderRadius: radio.md,
    paddingVertical: 14,
    paddingHorizontal: espacio.lg,
  },
  contadorCarrito: { minWidth: 28, height: 28, borderRadius: radio.full, backgroundColor: color.blanco, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  botonCarritoTexto: { color: color.blanco, fontWeight: '800', fontSize: 16, flex: 1 },
  opcion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: espacio.md,
    backgroundColor: color.blanco,
    borderWidth: 1.5,
    borderColor: color.tinta200,
    borderRadius: radio.md,
    padding: 14,
  },
  opcionActiva: { borderColor: color.marca500, backgroundColor: color.marca50 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: color.tinta300 },
  radioActivo: { borderColor: color.marca500, borderWidth: 6 },
  totalFila: { borderTopWidth: 1, borderTopColor: color.tinta200, paddingTop: espacio.md },
  marcaTarjeta: { width: 48, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  marcaTarjetaTexto: { color: color.blanco, fontWeight: '900', fontSize: 11, fontStyle: 'italic', letterSpacing: 0.5 },
  progreso: { flexDirection: 'row', backgroundColor: color.blanco, borderRadius: radio.lg, paddingVertical: espacio.lg, borderWidth: 1, borderColor: color.tinta200 },
  progresoLinea: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', justifyContent: 'center' },
  tramo: { flex: 1, height: 3, borderRadius: 2 },
  punto: { width: 28, height: 28, borderRadius: 14, backgroundColor: color.tinta100, alignItems: 'center', justifyContent: 'center' },
  puntoHecho: { backgroundColor: color.marca500 },
  puntoActual: { backgroundColor: color.marca500, boxShadow: `0 0 0 4px ${color.marca100}` },
});
