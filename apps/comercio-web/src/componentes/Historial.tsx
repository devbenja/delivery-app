// "Historial" (Fase 13): los pedidos terminados del comercio y el resumen del día.
// Contrato: contracts/api/pedidos.openapi.yaml v0.5.0 (GET /pedidos con cursor y GET /pedidos/resumen).
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { SesionVencida, type Api, type PedidoEnCurso, type ResumenDelDia } from '../api';
import { formatearPrecio } from '../dinero';
import { IconoAlerta, IconoCaja, IconoCerrar, IconoResumen } from './Iconos';

/** Cuántos pedidos trae cada página. */
export const POR_PAGINA = 10;

const FILTROS = [
  { id: 'todos', nombre: 'Todos', estados: ['ENTREGADO', 'CANCELADO'] },
  { id: 'entregados', nombre: 'Entregados', estados: ['ENTREGADO'] },
  // Al comercio solo le aparecen los cancelados que él rechazó (los que se cancelaron antes de pagar, nunca le llegaron).
  { id: 'rechazados', nombre: 'Rechazados', estados: ['CANCELADO'] },
] as const;

type Filtro = (typeof FILTROS)[number]['id'];

interface Props {
  api: Api;
  alVencer: () => void;
  /** Cambia cada vez que cambia el tablero de pedidos en curso: un pedido pudo terminar, así que se vuelve a pedir. */
  version: number;
}

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-NI', { timeZone: 'America/Managua', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Historial({ api, alVencer, version }: Props) {
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [pedidos, setPedidos] = useState<PedidoEnCurso[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [resumen, setResumen] = useState<ResumenDelDia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alVencerRef = useRef(alVencer);
  useEffect(() => {
    alVencerRef.current = alVencer;
  }, [alVencer]);

  const fallar = (err: unknown) => {
    if (err instanceof SesionVencida) return alVencerRef.current();
    setError('No se pudo cargar el historial. Prueba de nuevo en un momento.');
  };

  // Primera página: al entrar, al cambiar de filtro y cada vez que cambia el tablero.
  useEffect(() => {
    let activo = true;
    const estados = [...FILTROS.find((f) => f.id === filtro)!.estados];
    api
      .historial({ estado: estados, limite: POR_PAGINA })
      .then((pagina) => {
        if (!activo) return;
        setPedidos(pagina.pedidos);
        setCursor(pagina.siguiente_cursor);
        setError(null);
      })
      .catch((err) => activo && fallar(err));
    api
      .resumenDelDia()
      .then((r) => activo && setResumen(r))
      .catch((err) => activo && fallar(err));
    return () => {
      activo = false;
    };
  }, [api, filtro, version]); // eslint-disable-line react-hooks/exhaustive-deps

  /** "Cargar más": la página siguiente empieza donde quedó el marcapáginas. */
  async function cargarMas() {
    if (!cursor || cargando) return;
    setCargando(true);
    try {
      const estados = [...FILTROS.find((f) => f.id === filtro)!.estados];
      const pagina = await api.historial({ estado: estados, limite: POR_PAGINA, cursor });
      setPedidos((actuales) => [...(actuales ?? []), ...pagina.pedidos]);
      setCursor(pagina.siguiente_cursor);
    } catch (err) {
      fallar(err);
    } finally {
      setCargando(false);
    }
  }

  return (
    <section aria-labelledby="historial-titulo" className="rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tinta-200 px-5 py-4">
        <div>
          <h2 id="historial-titulo" className="text-lg font-bold text-tinta-900">
            Historial
          </h2>
          <p className="text-xs text-tinta-500">Los pedidos que ya terminaron: entregados y rechazados.</p>
        </div>
        <div role="tablist" aria-label="Filtrar historial" className="flex rounded-md bg-tinta-100 p-1">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filtro === f.id}
              onClick={() => {
                if (f.id === filtro) return;
                setPedidos(null);
                setFiltro(f.id);
              }}
              className={`rounded-sm px-3 py-1.5 text-sm font-semibold transition ${filtro === f.id ? 'bg-white text-tinta-900 shadow-sm' : 'text-tinta-500 hover:text-tinta-900'}`}
            >
              {f.nombre}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 px-5 pt-4 sm:grid-cols-3">
        <Dato titulo="Vendido hoy" valor={resumen ? formatearPrecio(resumen.total_vendido_centavos) : null} icono={IconoResumen} tono="bg-exito-50 text-exito-500" />
        <Dato titulo="Entregados hoy" valor={resumen ? String(resumen.entregados) : null} icono={IconoCaja} tono="bg-marca-50 text-marca-500" />
        <Dato titulo="Rechazados hoy" valor={resumen ? String(resumen.rechazados) : null} icono={IconoCerrar} tono="bg-peligro-50 text-peligro-500" />
      </div>

      {error && (
        <p role="status" className="mx-5 mt-4 flex items-start gap-2 rounded-sm bg-aviso-50 px-3 py-2.5 text-sm font-medium text-aviso-500">
          <IconoAlerta tamano={17} className="mt-px shrink-0" />
          {error}
        </p>
      )}

      {pedidos === null && !error && <div className="m-5 h-40 animate-pulse rounded-md bg-tinta-100" aria-label="Cargando" />}

      {pedidos?.length === 0 && (
        <div className="px-6 py-10 text-center">
          <p className="font-bold text-tinta-900">Todavía no hay pedidos terminados</p>
          <p className="mt-1 text-sm text-tinta-500">Cuando un pedido se entregue o lo rechaces, aparece aquí.</p>
        </div>
      )}

      {pedidos && pedidos.length > 0 && (
        <div className="overflow-x-auto px-5 pb-5 pt-4">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-tinta-200 text-xs font-semibold uppercase tracking-wider text-tinta-500">
                <th className="py-2 pr-3">Pedido</th>
                <th className="py-2 pr-3">Detalle</th>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2">Estado</th>
              </tr>
            </thead>
            <tbody>
              {pedidos.map((p) => (
                <tr key={p.id} className="border-b border-tinta-100 last:border-0">
                  <td className="py-3 pr-3 font-mono text-xs font-semibold text-tinta-500">#{p.id.slice(0, 8)}</td>
                  <td className="py-3 pr-3 font-semibold text-tinta-900">{p.items.map((i) => `${i.cantidad}× ${i.nombre}`).join(', ')}</td>
                  <td className="whitespace-nowrap py-3 pr-3 text-tinta-500">{fechaHora(p.creado_en)}</td>
                  <td className="py-3 pr-3 text-right font-bold tabular-nums text-tinta-900">{formatearPrecio(p.subtotal_centavos)}</td>
                  <td className="py-3">
                    {p.estado === 'ENTREGADO' ? (
                      <span className="rounded-full bg-exito-50 px-2.5 py-1 text-xs font-bold text-exito-500">Entregado</span>
                    ) : (
                      <span className="rounded-full bg-peligro-50 px-2.5 py-1 text-xs font-bold text-peligro-500">Rechazado</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cursor && (
            <div className="mt-4 flex justify-center">
              <button
                onClick={() => void cargarMas()}
                disabled={cargando}
                className="rounded-md px-4 py-2 text-sm font-semibold text-tinta-700 ring-1 ring-tinta-200 transition hover:bg-tinta-100 disabled:opacity-50"
              >
                {cargando ? 'Cargando…' : 'Cargar más'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Dato({ titulo, valor, icono: Icono, tono }: { titulo: string; valor: string | null; icono: ComponentType<{ tamano?: number }>; tono: string }) {
  return (
    <article aria-label={titulo} className="flex items-center gap-3 rounded-md border border-tinta-200 p-3">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-md ${tono}`}>
        <Icono tamano={17} />
      </span>
      <div>
        <p className="text-xs font-semibold text-tinta-500">{titulo}</p>
        <p className="text-lg font-extrabold tabular-nums text-tinta-900">
          {valor ?? <span className="inline-block h-5 w-10 animate-pulse rounded-sm bg-tinta-100 align-middle" />}
        </p>
      </div>
    </article>
  );
}
