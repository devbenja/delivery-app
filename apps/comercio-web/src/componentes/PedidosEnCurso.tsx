// "Pedidos en curso" (Fase 11): el tablero donde el comercio mueve cada pedido pagado por la máquina de estados.
// Contrato: contracts/api/pedidos.openapi.yaml v0.4.0 (GET /pedidos/activos, POST /pedidos/{id}/aceptar|rechazar|listo).
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { ErrorApi, SesionVencida, type AccionPedido, type Api, type PedidoEnCurso } from '../api';
import { formatearPrecio } from '../dinero';
import { agruparPorEtapa, ETAPAS, haceCuanto, type EstadoEnCurso } from '../etapas';
import { IconoAlerta, IconoBolsa, IconoCampana, IconoCerrar, IconoCheck, IconoMoto, IconoOlla, IconoReloj, IconoUbicacion } from './Iconos';
import { INTERVALO_MS } from './PedidosNuevos';

interface Props {
  api: Api;
  alVencer: () => void;
  /** Los pedidos en curso, cada vez que cambian: el panel cuenta los que esperan respuesta. */
  alCambiar?: (pedidos: PedidoEnCurso[]) => void;
}

const ICONOS: Record<EstadoEnCurso, ComponentType<{ tamano?: number }>> = {
  CONFIRMADO: IconoCampana,
  EN_PREPARACION: IconoOlla,
  LISTO_PARA_RETIRO: IconoBolsa,
  EN_CAMINO: IconoMoto,
};

const TONOS: Record<EstadoEnCurso, string> = {
  CONFIRMADO: 'bg-marca-500 text-white',
  EN_PREPARACION: 'bg-aviso-50 text-aviso-500',
  LISTO_PARA_RETIRO: 'bg-exito-50 text-exito-500',
  EN_CAMINO: 'bg-tinta-100 text-tinta-700',
};

const corto = (id: string) => id.slice(0, 8);

export function PedidosEnCurso({ api, alVencer, alCambiar }: Props) {
  const [pedidos, setPedidos] = useState<PedidoEnCurso[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [porRechazar, setPorRechazar] = useState<PedidoEnCurso | null>(null);
  const [ahora, setAhora] = useState(Date.now());
  const alVencerRef = useRef(alVencer);
  useEffect(() => {
    alVencerRef.current = alVencer;
  }, [alVencer]);

  useEffect(() => {
    if (pedidos) alCambiar?.(pedidos);
  }, [pedidos, alCambiar]);

  const refrescar = useCallback(async () => {
    try {
      const activos = await api.pedidosActivos();
      setPedidos(activos);
      setAhora(Date.now());
      return true;
    } catch (err) {
      if (err instanceof SesionVencida) alVencerRef.current();
      else setAviso('No se pudieron consultar los pedidos en curso. Se reintenta solo.');
      return false;
    }
  }, [api]);

  // Polling como en "Pedidos nuevos": la próxima consulta se agenda cuando termina la anterior.
  useEffect(() => {
    let activo = true;
    let proxima: ReturnType<typeof setTimeout> | undefined;
    async function ciclo() {
      await refrescar();
      if (activo) proxima = setTimeout(ciclo, INTERVALO_MS);
    }
    void ciclo();
    return () => {
      activo = false;
      clearTimeout(proxima);
    };
  }, [refrescar]);

  async function hacer(pedido: PedidoEnCurso, accion: AccionPedido) {
    setOcupado(pedido.id);
    setAviso(null);
    try {
      const actualizado = await api.accionPedido(pedido.id, accion);
      // Se ve el cambio al instante; el próximo polling lo confirma.
      setPedidos((actuales) => actuales?.map((p) => (p.id === actualizado.id ? actualizado : p)).filter((p) => p.estado !== 'CANCELADO') ?? null);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencerRef.current();
      // 409: el pedido ya no está donde lo veíamos (otra pestaña, el repartidor, un rechazo). Se explica y se refresca.
      if (err instanceof ErrorApi && err.status === 409) setAviso(`No se pudo: ${err.message}. Te mostramos cómo está ahora.`);
      else setAviso('No se pudo actualizar el pedido. Prueba de nuevo.');
      await refrescar();
    } finally {
      setOcupado(null);
      setPorRechazar(null);
    }
  }

  const grupos = pedidos ? agruparPorEtapa(pedidos) : null;

  return (
    <section aria-labelledby="pedidos-en-curso-titulo" className="rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tinta-200 px-5 py-4">
        <div>
          <h2 id="pedidos-en-curso-titulo" className="text-lg font-bold text-tinta-900">
            Pedidos en curso
          </h2>
          <p className="text-xs text-tinta-500">Acepta, prepara y entrega: cada pedido avanza de izquierda a derecha.</p>
        </div>
      </div>

      {aviso && (
        <p role="status" className="mx-5 mt-4 flex items-start gap-2 rounded-sm bg-aviso-50 px-3 py-2.5 text-sm font-medium text-aviso-500">
          <IconoAlerta tamano={17} className="mt-px shrink-0" />
          {aviso}
        </p>
      )}

      {porRechazar && (
        <div role="alertdialog" aria-label={`Rechazar pedido #${corto(porRechazar.id)}`} className="mx-5 mt-4 rounded-md border border-peligro-500/30 bg-peligro-50 p-4">
          <p className="text-sm font-bold text-tinta-900">¿Rechazar el pedido #{corto(porRechazar.id)}?</p>
          <p className="mt-1 text-sm text-tinta-700">El pedido se cancela y al cliente se le devuelve el dinero. No se puede deshacer.</p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => void hacer(porRechazar, 'rechazar')}
              disabled={ocupado !== null}
              className="rounded-md bg-peligro-500 px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50"
            >
              Sí, rechazar
            </button>
            <button onClick={() => setPorRechazar(null)} className="rounded-md px-3.5 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-white">
              Volver
            </button>
          </div>
        </div>
      )}

      {pedidos?.length === 0 && (
        <div className="mx-5 mt-4 flex items-center gap-3 rounded-md bg-tinta-100/60 px-4 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-tinta-500">
            <IconoBolsa tamano={18} />
          </span>
          <div>
            <p className="text-sm font-bold text-tinta-900">No hay pedidos en curso</p>
            <p className="text-xs text-tinta-500">Cuando un cliente pague, el pedido aparece en "Nuevos" y suena una alerta.</p>
          </div>
        </div>
      )}

      {/* Las cuatro columnas están siempre, aunque estén vacías: el comercio ve el camino completo. */}
      <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-4">
          {ETAPAS.map((etapa) => {
            const Icono = ICONOS[etapa.estado];
            const lista = grupos?.[etapa.estado] ?? [];
            const tituloId = `etapa-${etapa.estado}`;
            return (
              <div key={etapa.estado} className="flex min-w-0 flex-col rounded-md bg-tinta-100/60 p-3">
                <div className="flex items-center gap-2 px-1 pb-3">
                  <span className={`grid h-7 w-7 place-items-center rounded-md ${TONOS[etapa.estado]}`}>
                    <Icono tamano={15} />
                  </span>
                  <h3 id={tituloId} className="text-sm font-bold text-tinta-900">
                    {etapa.titulo} <span className="tabular-nums text-tinta-500">({lista.length})</span>
                  </h3>
                </div>
                <ul aria-labelledby={tituloId} className="flex flex-col gap-3">
                  {grupos === null && <li aria-hidden="true" className="h-24 animate-pulse rounded-md bg-white/70" />}
                  {grupos && lista.length === 0 && <li className="px-1 py-4 text-center text-xs text-tinta-500">{etapa.detalle}</li>}
                  {lista.map((p) => (
                    <Tarjeta
                      key={p.id}
                      pedido={p}
                      ahora={ahora}
                      ocupado={ocupado === p.id}
                      alAceptar={() => void hacer(p, 'aceptar')}
                      alRechazar={() => setPorRechazar(p)}
                      alListo={() => void hacer(p, 'listo')}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
    </section>
  );
}

function Tarjeta({
  pedido,
  ahora,
  ocupado,
  alAceptar,
  alRechazar,
  alListo,
}: {
  pedido: PedidoEnCurso;
  ahora: number;
  ocupado: boolean;
  alAceptar: () => void;
  alRechazar: () => void;
  alListo: () => void;
}) {
  const id = corto(pedido.id);
  return (
    <li className="rounded-md border border-tinta-200 bg-white p-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-semibold text-tinta-500">#{id}</span>
        <span className="flex items-center gap-1 text-xs font-medium text-tinta-500">
          <IconoReloj tamano={13} />
          {haceCuanto(pedido.creado_en, ahora)}
        </span>
      </div>
      <ul className="mt-2 space-y-0.5 text-sm font-semibold text-tinta-900">
        {pedido.items.map((item) => (
          <li key={item.producto_id}>{`${item.cantidad}× ${item.nombre}`}</li>
        ))}
      </ul>
      {pedido.notas && <p className="mt-2 rounded-sm bg-aviso-50 px-2 py-1 text-xs font-medium text-aviso-500">Nota: {pedido.notas}</p>}
      <p className="mt-2 flex items-start gap-1 text-xs text-tinta-500">
        <IconoUbicacion tamano={13} className="mt-px shrink-0" />
        {pedido.direccion_entrega.calle}
      </p>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-tinta-200 pt-3">
        <span className="text-sm font-extrabold tabular-nums text-tinta-900">{formatearPrecio(pedido.subtotal_centavos)}</span>
        {pedido.estado === 'LISTO_PARA_RETIRO' && <span className="text-xs font-semibold text-exito-500">Esperando al repartidor</span>}
        {pedido.estado === 'EN_CAMINO' && <span className="text-xs font-semibold text-tinta-500">En manos del repartidor</span>}
      </div>
      {pedido.estado === 'CONFIRMADO' && (
        <div className="mt-3 flex gap-2">
          <button
            onClick={alAceptar}
            disabled={ocupado}
            aria-label={`Aceptar pedido #${id}`}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-marca-500 px-3 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-marca-600 disabled:opacity-50"
          >
            <IconoCheck tamano={16} />
            Aceptar
          </button>
          <button
            onClick={alRechazar}
            disabled={ocupado}
            aria-label={`Rechazar pedido #${id}`}
            className="grid place-items-center rounded-md px-2.5 text-tinta-500 ring-1 ring-tinta-200 transition hover:bg-peligro-50 hover:text-peligro-500 disabled:opacity-50"
          >
            <IconoCerrar tamano={16} />
          </button>
        </div>
      )}
      {pedido.estado === 'EN_PREPARACION' && (
        <button
          onClick={alListo}
          disabled={ocupado}
          aria-label={`Marcar listo el pedido #${id}`}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md bg-exito-500 px-3 py-2 text-sm font-bold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50"
        >
          <IconoBolsa tamano={16} />
          Listo para retirar
        </button>
      )}
    </li>
  );
}
