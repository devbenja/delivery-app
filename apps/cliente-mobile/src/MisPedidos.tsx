// "Mis pedidos" (Fase 13): el historial del cliente, del más nuevo al más viejo, con "Cargar más" por cursor.
// Contrato: contracts/api/pedidos.openapi.yaml v0.5.0 (GET /pedidos). La lógica está en mis-pedidos.ts (con tests).
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { crearApi, SesionVencida, type Comercio, type Pedido } from './api';
import { etiquetaEstado, juntarPaginas, resumenDeItems } from './mis-pedidos';
import { puedeCalificar } from './calificar';
import { formatearPrecio } from './pedido-flujo';
import { color, espacio, numeros, radio, texto } from './tema';
import { Boton, BotonRedondo, e, Insignia, Mensaje, Tarjeta } from './ui';

type Api = ReturnType<typeof crearApi>;

const fecha = (iso: string) =>
  new Date(iso).toLocaleString('es-NI', { timeZone: 'America/Managua', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Solo se repite un pedido terminado: uno en curso todavía se puede seguir. */
const terminado = (p: Pedido) => p.estado === 'ENTREGADO' || p.estado === 'CANCELADO';

export function MisPedidos({
  api,
  alVer,
  alRepetir,
  alVolver,
  alVencer,
}: {
  api: Api;
  alVer: (pedidoId: string) => void;
  alRepetir: (pedido: Pedido, comercio: Comercio) => void;
  alVolver: () => void;
  alVencer: () => void;
}) {
  const [pedidos, setPedidos] = useState<Pedido[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [comercios, setComercios] = useState<Comercio[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fallar = (err: unknown) => {
    if (err instanceof SesionVencida) return alVencer();
    setError('No se pudieron cargar tus pedidos.');
  };

  useEffect(() => {
    let activo = true;
    api
      .misPedidos()
      .then((pagina) => {
        if (!activo) return;
        setPedidos(pagina.pedidos);
        setCursor(pagina.siguiente_cursor);
      })
      .catch((err) => activo && fallar(err));
    // Los nombres de los comercios: el pedido solo trae el id.
    api
      .comercios()
      .then((c) => activo && setComercios(c))
      .catch(() => undefined);
    return () => {
      activo = false;
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  /** La página siguiente empieza donde quedó el marcapáginas de la anterior. */
  async function cargarMas() {
    if (!cursor || cargando) return;
    setCargando(true);
    try {
      const pagina = await api.misPedidos(cursor);
      setPedidos((actuales) => juntarPaginas(actuales ?? [], pagina.pedidos));
      setCursor(pagina.siguiente_cursor);
    } catch (err) {
      fallar(err);
    } finally {
      setCargando(false);
    }
  }

  const comercioDe = (id: string) => comercios.find((c) => c.id === id);

  return (
    <ScrollView contentContainerStyle={e.pantalla}>
      <View style={e.fila}>
        <BotonRedondo simbolo="←" etiqueta="Volver al inicio" alTocar={alVolver} />
        <Text style={texto.tituloLg}>Mis pedidos</Text>
      </View>

      {error && <Mensaje texto={error} />}
      {pedidos === null && !error && [0, 1, 2].map((i) => <View key={i} style={{ height: 120, borderRadius: radio.lg, backgroundColor: color.tinta100 }} />)}
      {pedidos?.length === 0 && (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <Text style={{ fontSize: 40 }}>🧾</Text>
          <Text style={texto.tituloMd}>Todavía no pediste nada</Text>
          <Text style={[texto.pequeno, { textAlign: 'center' }]}>Cuando hagas tu primer pedido, aparece aquí.</Text>
          <Boton texto="Ver comercios" alTocar={alVolver} estilo={{ alignSelf: 'stretch', marginTop: espacio.sm }} />
        </Tarjeta>
      )}

      {pedidos?.map((p) => {
        const comercio = comercioDe(p.comercio_id);
        const estado = etiquetaEstado(p);
        return (
          <Tarjeta key={p.id} estilo={{ gap: espacio.sm }}>
            <View style={e.entre}>
              <Text style={[texto.tituloMd, { flex: 1 }]} numberOfLines={1}>
                {comercio?.nombre ?? 'Comercio'}
              </Text>
              <Insignia texto={estado.texto} tono={estado.tono} />
            </View>
            <Text style={texto.cuerpo}>{resumenDeItems(p)}</Text>
            <View style={e.entre}>
              <Text style={texto.pequeno}>
                {fecha(p.creado_en)} · <Text style={{ fontFamily: 'monospace' }}>#{p.id.slice(0, 8)}</Text>
              </Text>
              <Text style={[texto.tituloMd, numeros]}>{formatearPrecio(p.total_centavos)}</Text>
            </View>
            <View style={[e.fila, { gap: espacio.sm }]}>
              <Boton texto="Ver" alTocar={() => alVer(p.id)} variante="secundario" chico estilo={{ flex: 1 }} />
              {/* (Fase 20) Calificar abre el seguimiento del pedido entregado, donde está la tarjeta "¿Cómo te fue?". */}
              {puedeCalificar(p) && <Boton texto="★ Calificar" alTocar={() => alVer(p.id)} variante="secundario" chico estilo={{ flex: 1 }} />}
              {terminado(p) && comercio && (
                <Boton texto="↻  Volver a pedir" alTocar={() => alRepetir(p, comercio)} chico estilo={{ flex: 1 }} />
              )}
            </View>
          </Tarjeta>
        );
      })}

      {cursor && <Boton texto={cargando ? 'Cargando…' : 'Cargar más'} alTocar={() => void cargarMas()} deshabilitado={cargando} variante="fantasma" />}
    </ScrollView>
  );
}
