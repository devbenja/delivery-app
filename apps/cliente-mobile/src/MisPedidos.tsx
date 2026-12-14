// "Mis pedidos" (Fase 13): el historial del cliente, del más nuevo al más viejo, con "Cargar más" por cursor.
// Contrato: contracts/api/pedidos.openapi.yaml v0.5.0 (GET /pedidos). La lógica está en mis-pedidos.ts (con tests).
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { crearApi, SesionVencida, type Comercio, type Pedido } from './api';
import { etiquetaEstado, juntarPaginas, resumenDeItems, terminado } from './mis-pedidos';
import { puedeCalificar } from './calificar';
import { formatearPrecio } from './pedido-flujo';
import { color, espacio, numeros, radio, texto } from './tema';
import { IconoEnCirculo, Pantalla } from './pantalla';
import { Boton, e, Ficha, Insignia, Mensaje, Tarjeta } from './ui';
import { iconoComercio } from './visual';

type Api = ReturnType<typeof crearApi>;

const fecha = (iso: string) =>
  new Date(iso).toLocaleString('es-NI', { timeZone: 'America/Managua', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function MisPedidos({
  api,
  alVer,
  alRepetir,
  alInicio,
  alVencer,
}: {
  api: Api;
  alVer: (pedidoId: string) => void;
  alRepetir: (pedido: Pedido, comercio: Comercio) => void;
  /** A elegir comercio (cuando todavía no hay pedidos). */
  alInicio: () => void;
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
    <Pantalla titulo="Mis pedidos" conPestanas>
      {error && <Mensaje texto={error} />}
      {pedidos === null && !error && [0, 1, 2].map((i) => <View key={i} style={{ height: 120, borderRadius: radio.lg, backgroundColor: color.tinta100 }} />)}
      {pedidos?.length === 0 && (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <IconoEnCirculo nombre="receipt-outline" tamano={72} />
          <Text style={texto.tituloMd}>Todavía no pediste nada</Text>
          <Text style={[texto.pequeno, { textAlign: 'center' }]}>Cuando hagas tu primer pedido, aparece aquí.</Text>
          <Boton texto="Ver comercios" alTocar={alInicio} estilo={{ alignSelf: 'stretch', marginTop: espacio.sm }} />
        </Tarjeta>
      )}

      {pedidos?.map((p) => {
        const comercio = comercioDe(p.comercio_id);
        const estado = etiquetaEstado(p);
        return (
          <Tarjeta key={p.id}>
            <View style={e.fila}>
              <Ficha nombre={comercio?.nombre ?? 'Comercio'} icono={iconoComercio(comercio?.nombre ?? '')} tamano={44} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={texto.tituloMd} numberOfLines={1}>
                  {comercio?.nombre ?? 'Comercio'}
                </Text>
                <Text style={texto.pequeno} numberOfLines={1}>
                  {fecha(p.creado_en)} · #{p.id.slice(0, 8)}
                </Text>
              </View>
            </View>
            <Text style={texto.cuerpo}>{resumenDeItems(p)}</Text>
            <View style={[e.entre, { borderTopWidth: 1, borderTopColor: color.tinta200, paddingTop: espacio.md }]}>
              <Insignia texto={estado.texto} tono={estado.tono} />
              <Text style={[texto.tituloMd, numeros]}>{formatearPrecio(p.total_centavos)}</Text>
            </View>
            <View style={[e.fila, { gap: espacio.sm }]}>
              <Boton texto={terminado(p) ? 'Ver' : 'Seguir pedido'} alTocar={() => alVer(p.id)} variante={terminado(p) ? 'secundario' : 'principal'} chico estilo={{ flex: 1 }} />
              {/* (Fase 20) Calificar abre el seguimiento del pedido entregado, donde está la tarjeta "¿Cómo te fue?". */}
              {puedeCalificar(p) && <Boton texto="Calificar" icono="star-outline" alTocar={() => alVer(p.id)} variante="secundario" chico estilo={{ flex: 1 }} />}
              {terminado(p) && comercio && (
                <Boton texto="Repetir" etiqueta="Volver a pedir" icono="refresh" alTocar={() => alRepetir(p, comercio)} chico estilo={{ flex: 1 }} />
              )}
            </View>
          </Tarjeta>
        );
      })}

      {cursor && <Boton texto={cargando ? 'Cargando…' : 'Cargar más'} alTocar={() => void cargarMas()} deshabilitado={cargando} variante="fantasma" />}
    </Pantalla>
  );
}
