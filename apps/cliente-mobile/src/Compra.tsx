// Pantallas de compra: elegir comercio → armar el carrito → pedir → (saga) reservar, pagar → seguir la moto.
// Cada paso de la saga lo decide el backend; la app solo mira el estado del pedido y muestra la pantalla que toca.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crearApi, ErrorApi, SesionVencida, type Comercio, type CotizacionEnvio, type ManejoDeSesion, type Pago, type Pedido, type ProductoEncontrado, type Usuario } from './api';
import { agruparPorComercio, debeBuscar, ESPERA_BUSQUEDA_MS, separarDestacado, textoABuscar } from './busqueda';
import { cotizacionVigente, estadoDeApertura, type Apertura, type Semana } from './envio';
import { carritoParaRepetir } from './mis-pedidos';
import { codigoValido, cuponParaElCarrito, normalizarCodigo, totalConDescuento, type CuponAplicado } from './cupon';
import { textoPromedio } from './calificar';
import { agregar, cantidadDe, carritoVacio, itemsDelPedido, quitar, totalCentavos, unidades, type Carrito, type ProductoMenu } from './carrito';
import {
  BARRIOS_MANAGUA,
  formatearPrecio,
  IntentoDePago,
  pantallaDelPedido,
  pasoDelPedido,
  PASOS_DEL_PEDIDO,
  TARJETAS_DE_PRUEBA,
  textoMotivo,
  textoRechazo,
} from './pedido-flujo';
import { color, espacio, numeros, radio, sombra, texto } from './tema';
import { fuenteDeFoto, porComercio, type Foto } from './fotos';
import { Boton, BotonRedondo, Campo, e, Ficha, ImagenConRespaldo, Insignia, Mensaje, Tarjeta } from './ui';
import { iconoComercio, iniciales, tonoDe } from './visual';

type Api = ReturnType<typeof crearApi>;

/** Cada cuánto se mira el estado del pedido mientras la saga avanza (reserva y confirmación tardan ~1 s). */
const INTERVALO_SAGA_MS = 1_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const normalizar = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// ───────────────────────── Inicio ─────────────────────────

export function Inicio({
  usuario,
  api,
  alElegirComercio,
  alSeguir,
  alMisPedidos,
  alAvisos,
  alSalir,
  alCerrarTodas,
}: {
  usuario: Usuario;
  api: Api;
  /** `productoId`: el producto que se eligió en la búsqueda (Fase 17), para mostrarlo arriba del menú. */
  alElegirComercio: (c: Comercio, productoId?: string) => void;
  alSeguir: (pedidoId: string) => void;
  alMisPedidos: () => void;
  /** (Fase 19) Qué avisos suenan en el celular. */
  alAvisos: () => void;
  alSalir: () => void;
  /** Cerrar la sesión en todos los dispositivos (si perdiste el teléfono o entraste en uno ajeno). */
  alCerrarTodas: () => void;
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
  const [numero, setNumero] = useState('');
  /** Resultados de la búsqueda de productos (Fase 17): `null` si no se buscó; 'error' si falló. */
  const [encontrados, setEncontrados] = useState<ProductoEncontrado[] | 'error' | null>(null);
  const valido = UUID.test(numero.trim());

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
    <ScrollView contentContainerStyle={e.pantalla}>
      <View style={e.entre}>
        <View style={{ gap: 2 }}>
          <Text style={texto.micro}>Entregar en</Text>
          <Text style={[texto.tituloMd, { fontSize: 16 }]}>📍 Managua, Nicaragua</Text>
        </View>
        <View style={e.fila}>
          <Boton texto="🧾 Mis pedidos" alTocar={alMisPedidos} variante="secundario" chico />
          <BotonRedondo simbolo="🔔" etiqueta="Avisos" alTocar={alAvisos} />
          <Boton texto="Salir" alTocar={alSalir} variante="fantasma" chico />
          <View style={[s.avatar, { backgroundColor: tonoDe(usuario.nombre) }]} aria-hidden>
            <Text style={s.avatarTexto}>{iniciales(usuario.nombre)}</Text>
          </View>
        </View>
      </View>

      <View style={{ gap: 4, marginTop: espacio.sm }}>
        <Text style={texto.cuerpo}>Hola, {nombre} 👋</Text>
        <Text style={texto.tituloXl}>¿Qué se te antoja hoy?</Text>
      </View>

      <Campo value={busqueda} onChangeText={setBusqueda} placeholder="🔍  Buscar comercio o comida" accessibilityLabel="Buscar comercio o comida" style={{ backgroundColor: color.tinta100, borderColor: color.tinta100 }} />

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

      <View style={s.banner}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={s.bannerTitulo}>Pide, paga y míralo llegar</Text>
          <Text style={s.bannerTexto}>Pagas con tarjeta en la app y sigues a tu repartidor en el mapa, en vivo.</Text>
        </View>
        <Text style={{ fontSize: 52 }} aria-hidden>
          🛵
        </Text>
      </View>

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
                {estrellas && <Text style={[texto.pequeno, numeros, { color: color.tinta900, fontWeight: '700' }]}>{textoPromedio(estrellas.get(c.id))}</Text>}
              </View>
              <Text style={texto.pequeno}>🛵 Delivery en Managua · 💳 Pago con tarjeta</Text>
            </View>
          </Pressable>
        );
      })}

      <Tarjeta estilo={{ marginTop: espacio.sm }}>
        <View style={e.fila}>
          <View style={s.iconoCirculo}>
            <Text style={{ fontSize: 20 }}>📦</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={texto.tituloMd}>¿Ya pediste?</Text>
            <Text style={texto.pequeno}>Pega tu número de pedido para seguirlo.</Text>
          </View>
        </View>
        <Campo
          value={numero}
          onChangeText={setNumero}
          autoCapitalize="none"
          placeholder="ej. 3f2b6c1e-…"
          accessibilityLabel="Número de pedido"
          onSubmitEditing={() => valido && alSeguir(numero.trim())}
        />
        <Boton texto="Ver mi pedido" alTocar={() => alSeguir(numero.trim())} deshabilitado={!valido} variante="secundario" />
      </Tarjeta>

      <Boton texto="Cerrar sesión en todos los dispositivos" alTocar={alCerrarTodas} variante="fantasma" chico />
    </ScrollView>
  );
}

// ───────────────────────── Menú y carrito ─────────────────────────

export function Menu({
  usuario,
  api,
  comercio,
  repetir,
  destacado,
  alPedir,
  alVolver,
  alVencer,
}: {
  usuario: Usuario;
  api: Api;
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
  const [paso, setPaso] = useState<'menu' | 'carrito'>('menu');
  const [barrio, setBarrio] = useState(0);
  const [referencia, setReferencia] = useState('');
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

  useEffect(() => {
    api
      .horarios()
      .then((lista) => setApertura(estadoDeApertura(lista.find((h) => h.comercio_id === comercio.id)?.semana)))
      .catch(() => setApertura(undefined));
  }, [api, comercio.id]);

  /** Pide la cotización del envío al barrio elegido. Despacho la firma; vence en 10 minutos. */
  async function cotizar(): Promise<CotizacionEnvio> {
    const { lat, lng } = BARRIOS_MANAGUA[barrio];
    const c = await api.cotizarEnvio(comercio.id, { lat, lng });
    setCotizacion({ estado: 'lista', c });
    return c;
  }

  // Cada vez que se abre el carrito o se cambia de barrio, se vuelve a cotizar.
  useEffect(() => {
    if (paso !== 'carrito') return;
    let vigente = true;
    setCotizacion({ estado: 'cargando' });
    const { lat, lng } = BARRIOS_MANAGUA[barrio];
    api
      .cotizarEnvio(comercio.id, { lat, lng })
      .then((c) => vigente && setCotizacion({ estado: 'lista', c }))
      .catch((err) => {
        if (!vigente) return;
        if (err instanceof SesionVencida) return alVencer();
        setCotizacion({ estado: 'error', mensaje: err instanceof ErrorApi ? err.message : 'No se pudo calcular el envío.' });
      });
    return () => {
      vigente = false;
    };
  }, [api, comercio.id, paso, barrio]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setEnviando(true);
    setError(null);
    const { calle, lat, lng } = BARRIOS_MANAGUA[barrio];
    const crear = (c: CotizacionEnvio) =>
      api.crearPedido({
        cliente_id: usuario.id,
        comercio_id: comercio.id,
        moneda: carrito.lineas[0].producto.moneda,
        items: itemsDelPedido(carrito),
        direccion_entrega: { calle, lat, lng, ...(referencia.trim() ? { referencia: referencia.trim() } : {}) },
        cotizacion_envio: c.cotizacion,
        ...(cuponVigente ? { codigo_cupon: cuponVigente.codigo } : {}),
      });
    try {
      // Una cotización vieja (más de ~10 min con el carrito abierto) se renueva antes de mandar el pedido.
      const actual = cotizacion.estado === 'lista' && cotizacionVigente(cotizacion.c) ? cotizacion.c : await cotizar();
      let pedido: Pedido;
      try {
        pedido = await crear(actual);
      } catch (err) {
        // Venció justo en el camino: se pide otra y se reintenta una sola vez.
        if (!(err instanceof ErrorApi && err.titulo === 'Cotización vencida')) throw err;
        pedido = await crear(await cotizar());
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
  const envio = cotizacion.estado === 'lista' ? cotizacion.c : null;
  const cuponVigente = cuponParaElCarrito(cupon, subtotalActual);
  const totalConEnvio = formatearPrecio(totalConDescuento(subtotalActual, cuponVigente?.descuento_centavos ?? 0, envio?.costo_envio_centavos ?? 0));
  const cerrado = apertura?.abierto === false;
  const lista = separarDestacado(productos ?? [], destacado);

  if (paso === 'carrito') {
    return (
      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={e.pantalla}>
          <View style={e.fila}>
            <BotonRedondo simbolo="←" etiqueta="Volver al menú" alTocar={() => setPaso('menu')} />
            <View>
              <Text style={texto.tituloLg}>Tu pedido</Text>
              <Text style={texto.pequeno}>{comercio.nombre}</Text>
            </View>
          </View>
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
          <View style={{ gap: espacio.sm }}>
            {BARRIOS_MANAGUA.map((b, i) => {
              const activo = i === barrio;
              return (
                <Pressable
                  key={b.calle}
                  onPress={() => setBarrio(i)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: activo }}
                  style={[s.opcion, activo && s.opcionActiva]}
                >
                  <Text style={{ fontSize: 18 }}>📍</Text>
                  <Text style={[texto.cuerpo, { flex: 1, color: color.tinta900, fontWeight: activo ? '700' : '500' }]}>{b.calle}</Text>
                  <View style={[s.radio, activo && s.radioActivo]} />
                </Pressable>
              );
            })}
          </View>
          <Campo
            etiqueta="Referencia para el repartidor"
            value={referencia}
            onChangeText={setReferencia}
            maxLength={200}
            placeholder="ej. del semáforo, 2 c. al lago"
            accessibilityLabel="Referencia"
          />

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
              <Text style={[texto.cuerpo, numeros]}>{envio ? formatearPrecio(envio.costo_envio_centavos) : cotizacion.estado === 'cargando' ? 'Calculando…' : '—'}</Text>
            </View>
            <View style={[e.entre, s.totalFila]}>
              <Text style={texto.tituloMd}>Total</Text>
              <Text style={[texto.tituloMd, numeros]}>{envio ? totalConEnvio : '…'}</Text>
            </View>
            {cotizacion.estado === 'error' && <Mensaje texto={cotizacion.mensaje} />}
            <Text style={texto.pequeno}>
              El envío se calcula por la distancia de ruta y se respeta por 10 minutos. Pagas con tarjeta en el siguiente paso, cuando el comercio confirme que tiene todo.
            </Text>
          </Tarjeta>
          {error && <Mensaje texto={error} />}
        </ScrollView>
        <View style={s.barraInferior}>
          <Boton
            texto={enviando ? 'Enviando…' : cerrado ? 'Cerrado ahora' : envio ? `Hacer pedido · ${totalConEnvio}` : 'Calculando el envío…'}
            alTocar={pedir}
            deshabilitado={enviando || cerrado || !envio}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={[e.pantalla, { paddingTop: 0, paddingHorizontal: 0 }]}>
        <View style={[s.cabeceraMenu, { backgroundColor: tonoDe(comercio.nombre) }]}>
          <ImagenConRespaldo
            uri={fuenteDeFoto(comercio.foto, 400)}
            estilo={StyleSheet.absoluteFill}
            respaldo={
              <Text style={{ fontSize: 72 }} aria-hidden>
                {iconoComercio(comercio.nombre)}
              </Text>
            }
          />
          <View style={s.volverFlotante}>
            <BotonRedondo simbolo="←" etiqueta="Volver a los comercios" alTocar={alVolver} claro />
          </View>
        </View>
        <View style={{ paddingHorizontal: espacio.lg, gap: espacio.lg }}>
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

      {unidades(carrito) > 0 && (
        <View style={s.barraInferior}>
          <Pressable onPress={() => setPaso('carrito')} accessibilityRole="button" style={({ pressed }) => [s.botonCarrito, pressed && { backgroundColor: color.marca600 }]}>
            <View style={s.contadorCarrito}>
              <Text style={{ color: color.marca600, fontWeight: '800' }}>{unidades(carrito)}</Text>
            </View>
            <Text style={s.botonCarritoTexto}>Ver mi pedido</Text>
            <Text style={[s.botonCarritoTexto, numeros, { flex: 0 }]}>{total}</Text>
          </Pressable>
        </View>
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
        <Text style={s.agregarTexto}>+</Text>
      </Pressable>
    );
  }
  return (
    <View style={s.contador}>
      <BotonRedondo simbolo="−" etiqueta={`Quitar un ${p.nombre}`} alTocar={() => alRestar(p)} tamano={32} claro />
      <Text style={[texto.tituloMd, numeros, { minWidth: 22, textAlign: 'center' }]} accessibilityLabel={`Cantidad de ${p.nombre}`}>
        {cantidad}
      </Text>
      <BotonRedondo simbolo="+" etiqueta={`Sumar un ${p.nombre}`} alTocar={() => alSumar(p)} deshabilitado={sinMas} tamano={32} claro />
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
    <ScrollView contentContainerStyle={e.pantalla}>
      <View style={e.fila}>
        <BotonRedondo simbolo="←" etiqueta="Volver al inicio" alTocar={alVolver} />
        <View style={{ flex: 1 }}>
          <Text style={texto.tituloLg}>Tu pedido</Text>
          <Text style={[texto.pequeno, { fontFamily: 'monospace' }]}>#{pedidoId.slice(0, 8)}</Text>
        </View>
        {pedido && <Text style={[texto.tituloMd, numeros]}>{formatearPrecio(pedido.total_centavos)}</Text>}
      </View>

      {pedido && pantalla !== 'cancelado' && <Progreso paso={pasoDelPedido(pedido.estado)} />}

      {error && <Mensaje texto={error} tono="aviso" />}
      {!pedido && !error && <View style={[s.esqueleto, { height: 160 }]} />}

      {pantalla === 'reservando' && (
        <Estado icono="⏳" titulo="Reservando tus productos…" texto="El comercio está apartando lo que pediste. Tarda unos segundos." tono={color.info50} />
      )}

      {pantalla === 'pagar' && pedido && (
        <Pagar api={api} pedido={pedido} alPagoAprobado={() => setRefresco((n) => n + 1)} alCancelado={setPedido} alVencer={alVencer} />
      )}

      {pantalla === 'seguimiento' && (
        <Estado icono="👨‍🍳" titulo="¡Pedido confirmado!" texto="Pago aprobado. Le avisamos al comercio para que lo acepte…" tono={color.exito50} />
      )}

      {pantalla === 'cancelado' && pedido && (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <View style={[s.iconoGrande, { backgroundColor: color.peligro50 }]}>
            <Text style={{ fontSize: 36 }}>✕</Text>
          </View>
          <Text style={texto.tituloLg}>Pedido cancelado</Text>
          <Text style={[texto.cuerpo, { textAlign: 'center' }]}>{textoMotivo(pedido.motivo_cancelacion)}</Text>
          <Boton texto="Volver a los comercios" alTocar={alVolver} estilo={{ alignSelf: 'stretch', marginTop: espacio.sm }} />
        </Tarjeta>
      )}
    </ScrollView>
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

function Estado({ icono, titulo, texto: detalle, tono }: { icono: string; titulo: string; texto: string; tono: string }) {
  return (
    <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
      <View style={[s.iconoGrande, { backgroundColor: tono }]}>
        <Text style={{ fontSize: 36 }}>{icono}</Text>
      </View>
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
    return <Estado icono="✅" titulo="Pago aprobado" texto="Confirmando el pedido con la cocina…" tono={color.exito50} />;
  }

  return (
    <View style={{ gap: espacio.lg }}>
      <Tarjeta>
        <View style={e.entre}>
          <Text style={texto.tituloMd}>Paga tu pedido</Text>
          {minutos !== null && <Insignia texto={`⏱ ${minutos} min para pagar`} tono={minutos <= 3 ? 'peligro' : 'aviso'} />}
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
      <Text style={[texto.pequeno, { textAlign: 'center' }]}>🔒 La app nunca ve el número de tu tarjeta: la pasarela le da un token.</Text>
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

const s = StyleSheet.create({
  avatar: { width: 40, height: 40, borderRadius: radio.full, alignItems: 'center', justifyContent: 'center' },
  avatarTexto: { fontWeight: '800', color: color.tinta900 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, backgroundColor: color.tinta900, borderRadius: radio.lg, padding: espacio.xl, overflow: 'hidden' },
  bannerTitulo: { color: color.blanco, fontSize: 18, fontWeight: '800' },
  bannerTexto: { color: 'rgba(255,255,255,0.7)', fontSize: 13, lineHeight: 18 },
  esqueleto: { height: 200, borderRadius: radio.lg, backgroundColor: color.tinta100 },
  comercio: { backgroundColor: color.blanco, borderRadius: radio.lg, overflow: 'hidden', borderWidth: 1, borderColor: color.tinta200, ...sombra.sm },
  portada: { height: 128, alignItems: 'center', justifyContent: 'center' },
  iconoCirculo: { width: 44, height: 44, borderRadius: radio.full, backgroundColor: color.marca50, alignItems: 'center', justifyContent: 'center' },
  cabeceraMenu: { height: 180, alignItems: 'center', justifyContent: 'center' },
  insigniaPortada: { position: 'absolute', left: espacio.md, top: espacio.md },
  volverFlotante: { position: 'absolute', top: espacio.lg, left: espacio.lg, zIndex: 1 },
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
  agregar: { width: 40, height: 40, borderRadius: radio.full, backgroundColor: color.marca500, alignItems: 'center', justifyContent: 'center', ...sombra.sm },
  agregarTexto: { color: color.blanco, fontSize: 24, fontWeight: '700', lineHeight: 26 },
  contador: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: color.tinta100, borderRadius: radio.full, padding: 4 },
  barraInferior: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: espacio.lg,
    backgroundColor: color.blanco,
    borderTopLeftRadius: radio.xl,
    borderTopRightRadius: radio.xl,
    ...sombra.lg,
  },
  botonCarrito: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: espacio.md,
    backgroundColor: color.marca500,
    borderRadius: radio.md,
    paddingVertical: 14,
    paddingHorizontal: espacio.lg,
    maxWidth: 528,
    width: '100%',
    alignSelf: 'center',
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
  iconoGrande: { width: 76, height: 76, borderRadius: radio.full, alignItems: 'center', justifyContent: 'center', marginBottom: espacio.sm },
  progreso: { flexDirection: 'row', backgroundColor: color.blanco, borderRadius: radio.lg, paddingVertical: espacio.lg, borderWidth: 1, borderColor: color.tinta200 },
  progresoLinea: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', justifyContent: 'center' },
  tramo: { flex: 1, height: 3, borderRadius: 2 },
  punto: { width: 28, height: 28, borderRadius: 14, backgroundColor: color.tinta100, alignItems: 'center', justifyContent: 'center' },
  puntoHecho: { backgroundColor: color.marca500 },
  puntoActual: { backgroundColor: color.marca500, boxShadow: `0 0 0 4px ${color.marca100}` },
});
