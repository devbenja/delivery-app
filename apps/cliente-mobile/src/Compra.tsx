// Pantallas de compra: elegir comercio → armar el carrito → pedir → (saga) reservar, pagar → seguir la moto.
// Cada paso de la saga lo decide el backend; la app solo mira el estado del pedido y muestra la pantalla que toca.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Pressable, Text, TextInput, View } from 'react-native';
import { crearApi, ErrorApi, SesionVencida, type Comercio, type Pago, type Pedido, type Usuario } from './api';
import { agregar, cantidadDe, carritoVacio, itemsDelPedido, quitar, totalCentavos, unidades, type ProductoMenu } from './carrito';
import { BARRIOS_MANAGUA, formatearPrecio, IntentoDePago, pantallaDelPedido, TARJETAS_DE_PRUEBA, textoMotivo, textoRechazo } from './pedido-flujo';
import { Boton, estilos } from './ui';

type Api = ReturnType<typeof crearApi>;

/** Cada cuánto se mira el estado del pedido mientras la saga avanza (reserva y confirmación tardan ~1 s). */
const INTERVALO_SAGA_MS = 1_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function Inicio({
  usuario,
  api,
  alElegirComercio,
  alSeguir,
  alSalir,
}: {
  usuario: Usuario;
  api: Api;
  alElegirComercio: (c: Comercio) => void;
  alSeguir: (pedidoId: string) => void;
  alSalir: () => void;
}) {
  const [comercios, setComercios] = useState<Comercio[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const valido = UUID.test(texto.trim());

  useEffect(() => {
    api
      .comercios()
      .then(setComercios)
      .catch(() => setError('No se pudo cargar la lista de comercios.'));
  }, [api]);

  return (
    <ScrollView contentContainerStyle={estilos.pantalla}>
      <View style={estilos.cabecera}>
        <Text style={estilos.nombre}>Hola, {usuario.nombre}</Text>
        <Boton texto="Salir" alTocar={alSalir} secundario />
      </View>

      <Text style={estilos.subtitulo}>¿Dónde quieres pedir?</Text>
      {error && <Text style={estilos.error}>{error}</Text>}
      {comercios === null && !error && <Text style={estilos.detalle}>Cargando…</Text>}
      {comercios?.length === 0 && <Text style={estilos.detalle}>Todavía no hay comercios.</Text>}
      {comercios?.map((c) => (
        <Pressable key={c.id} onPress={() => alElegirComercio(c)} accessibilityRole="button" style={estilos.tarjeta}>
          <Text style={estilos.subtitulo}>{c.nombre}</Text>
          <Text style={estilos.detalle}>Ver menú →</Text>
        </Pressable>
      ))}

      <Text style={[estilos.etiqueta, { marginTop: 16 }]}>¿Ya pediste? Número de pedido</Text>
      <TextInput
        style={estilos.campo}
        value={texto}
        onChangeText={setTexto}
        autoCapitalize="none"
        placeholder="ej. 3f2b6c1e-..."
        accessibilityLabel="Número de pedido"
        onSubmitEditing={() => valido && alSeguir(texto.trim())}
      />
      <Boton texto="Ver mi pedido" alTocar={() => alSeguir(texto.trim())} deshabilitado={!valido} />
    </ScrollView>
  );
}

export function Menu({
  usuario,
  api,
  comercio,
  alPedir,
  alVolver,
  alVencer,
}: {
  usuario: Usuario;
  api: Api;
  comercio: Comercio;
  alPedir: (pedidoId: string) => void;
  alVolver: () => void;
  alVencer: () => void;
}) {
  const [productos, setProductos] = useState<ProductoMenu[] | null>(null);
  const [carrito, setCarrito] = useState(() => carritoVacio(comercio.id));
  const [barrio, setBarrio] = useState(0);
  const [referencia, setReferencia] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .menu(comercio.id)
      .then(setProductos)
      .catch(() => setError('No se pudo cargar el menú.'));
  }, [api, comercio.id]);

  async function pedir() {
    setEnviando(true);
    setError(null);
    const { calle, lat, lng } = BARRIOS_MANAGUA[barrio];
    try {
      const pedido = await api.crearPedido({
        cliente_id: usuario.id,
        comercio_id: comercio.id,
        moneda: carrito.lineas[0].producto.moneda,
        items: itemsDelPedido(carrito),
        direccion_entrega: { calle, lat, lng, ...(referencia.trim() ? { referencia: referencia.trim() } : {}) },
      });
      alPedir(pedido.id);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setError(err instanceof ErrorApi ? err.message : 'No se pudo conectar con el servidor.');
      setEnviando(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={estilos.pantalla}>
      <View style={estilos.cabecera}>
        <Boton texto="← Comercios" alTocar={alVolver} secundario />
        <Text style={estilos.nombre}>{comercio.nombre}</Text>
      </View>

      {productos === null && !error && <Text style={estilos.detalle}>Cargando menú…</Text>}
      {productos?.length === 0 && <Text style={estilos.detalle}>Este comercio todavía no cargó productos.</Text>}
      {productos?.map((p) => {
        const cantidad = cantidadDe(carrito, p.id);
        return (
          <View key={p.id} style={[estilos.tarjeta, !p.disponible && { opacity: 0.5 }]}>
            <View style={estilos.fila}>
              <View style={{ flex: 1 }}>
                <Text style={estilos.subtitulo}>{p.nombre}</Text>
                <Text style={estilos.texto}>{formatearPrecio(p.precio_centavos)}</Text>
                {!p.disponible && <Text style={estilos.detalle}>Agotado</Text>}
              </View>
              {cantidad > 0 && <Boton texto="−" etiqueta={`Quitar un ${p.nombre}`} alTocar={() => setCarrito((c) => quitar(c, p.id))} secundario />}
              {cantidad > 0 && <Text style={estilos.subtitulo} accessibilityLabel={`Cantidad de ${p.nombre}`}>{cantidad}</Text>}
              <Boton
                texto="+"
                etiqueta={`Sumar un ${p.nombre}`}
                alTocar={() => setCarrito((c) => agregar(c, p))}
                deshabilitado={!p.disponible || cantidad >= p.stock}
                secundario
              />
            </View>
          </View>
        );
      })}

      {unidades(carrito) > 0 && (
        <View style={estilos.tarjeta}>
          <Text style={estilos.subtitulo}>¿A dónde lo llevamos?</Text>
          <View style={[estilos.fila, { flexWrap: 'wrap', justifyContent: 'flex-start' }]}>
            {BARRIOS_MANAGUA.map((b, i) => (
              <Pressable key={b.calle} onPress={() => setBarrio(i)} accessibilityRole="radio" accessibilityState={{ selected: i === barrio }} style={[estilos.chip, i === barrio && estilos.chipActivo]}>
                <Text style={estilos.botonTexto}>{b.calle.replace(', Managua', '')}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            style={estilos.campo}
            value={referencia}
            onChangeText={setReferencia}
            maxLength={200}
            placeholder="Referencia (ej. del semáforo, 2 c. al lago)"
            accessibilityLabel="Referencia"
          />
          {error && <Text style={estilos.error}>{error}</Text>}
          <Boton texto={`Pedir ${unidades(carrito)} · ${formatearPrecio(totalCentavos(carrito))}`} alTocar={pedir} deshabilitado={enviando} />
        </View>
      )}
    </ScrollView>
  );
}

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
    <ScrollView contentContainerStyle={estilos.pantalla}>
      <View style={estilos.cabecera}>
        <Boton texto="← Inicio" alTocar={alVolver} secundario />
        {pedido && <Text style={estilos.subtitulo}>{formatearPrecio(pedido.total_centavos)}</Text>}
      </View>
      {error && <Text style={estilos.error}>{error}</Text>}
      {!pedido && !error && <Text style={estilos.detalle}>Cargando pedido…</Text>}

      {pantalla === 'reservando' && (
        <View style={estilos.tarjeta}>
          <Text style={estilos.subtitulo}>⏳ Reservando tus productos…</Text>
          <Text style={estilos.detalle}>El comercio está apartando lo que pediste.</Text>
        </View>
      )}

      {pantalla === 'pagar' && pedido && (
        <Pagar api={api} pedido={pedido} alPagoAprobado={() => setRefresco((n) => n + 1)} alCancelado={setPedido} alVencer={alVencer} />
      )}

      {pantalla === 'seguimiento' && (
        <View style={estilos.tarjeta}>
          <Text style={estilos.exito}>✅ Pedido confirmado</Text>
          <Text style={estilos.detalle}>La cocina ya lo tiene. Buscando quién lo lleva…</Text>
        </View>
      )}

      {pantalla === 'cancelado' && pedido && (
        <View style={estilos.tarjeta}>
          <Text style={estilos.subtitulo}>❌ Pedido cancelado</Text>
          <Text style={estilos.texto}>{textoMotivo(pedido.motivo_cancelacion)}</Text>
          <Boton texto="Volver a los comercios" alTocar={alVolver} />
        </View>
      )}
    </ScrollView>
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
    return (
      <View style={estilos.tarjeta}>
        <Text style={estilos.exito}>✅ Pago aprobado</Text>
        <Text style={estilos.detalle}>Confirmando el pedido con la cocina…</Text>
      </View>
    );
  }

  return (
    <View style={estilos.tarjeta}>
      <Text style={estilos.subtitulo}>💳 Paga tu pedido</Text>
      <Text style={estilos.detalle}>Tus productos están reservados{minutos !== null ? ` por ${minutos} min más` : ''}.</Text>
      {resultado?.estado === 'RECHAZADO' && (
        <Text style={estilos.aviso} accessibilityRole="alert">
          {textoRechazo(resultado.motivo_rechazo)} Prueba con otra tarjeta o cancela el pedido.
        </Text>
      )}
      {TARJETAS_DE_PRUEBA.map((t) => (
        <Pressable
          key={t.token}
          onPress={() => setTarjeta(t.token)}
          accessibilityRole="radio"
          accessibilityState={{ selected: t.token === tarjeta }}
          style={[estilos.chip, t.token === tarjeta && estilos.chipActivo]}
        >
          <Text style={estilos.botonTexto}>{t.etiqueta}</Text>
        </Pressable>
      ))}
      {error && <Text style={estilos.error}>{error}</Text>}
      <Boton texto={`Pagar ${formatearPrecio(pedido.total_centavos)}`} alTocar={pagar} deshabilitado={enviando} />
      <Boton texto="Cancelar pedido" alTocar={cancelar} deshabilitado={enviando} secundario />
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

export const useApi = (token: string) => useMemo(() => crearApi(token), [token]);
