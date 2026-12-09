// Fase 21 (docs/adr/017-libro-contable.md): el reporte del libro contable. Cada asiento suma cero; el libro no se
// edita: un error se compensa con una reversa, que queda a la vista junto al original.
import { useCallback, useEffect, useState } from 'react';
import { ErrorApi, SesionVencida, type Api, type Asiento, type ReporteGanancias } from '../api';
import { formatearPrecio } from '../dinero';
import { haceCuanto, idCorto } from '../visual';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

const MOTIVO_MINIMO = 5;

/** "REPARTIDOR:…" → "Repartidor #1a2b3c4d"; "PLATAFORMA:ENVIOS" → "Envíos". */
function nombreCuenta(cuenta: string): string {
  if (cuenta.startsWith('REPARTIDOR:')) return `Repartidor #${idCorto(cuenta.slice('REPARTIDOR:'.length))}`;
  return { 'PLATAFORMA:ENVIOS': 'Envíos', 'PLATAFORMA:COMISIONES': 'Comisiones', 'PLATAFORMA:PROPINAS': 'Propinas' }[cuenta] ?? cuenta;
}

export function Ganancias({ api, alVencer }: { api: Api; alVencer: () => void }) {
  const [reporte, setReporte] = useState<ReporteGanancias | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aRevertir, setARevertir] = useState<Asiento | null>(null);

  const cargar = useCallback(
    async (d?: string, h?: string) => {
      try {
        const r = await api.reporteGanancias(d || undefined, h || undefined);
        setReporte(r);
        setDesde(r.desde);
        setHasta(r.hasta);
        setError(null);
      } catch (err) {
        if (err instanceof SesionVencida) return alVencer();
        setError(err instanceof ErrorApi && err.status === 400 ? err.message : 'No se pudo cargar el reporte del libro.');
      }
    },
    [api, alVencer],
  );

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const revertidos = new Set(reporte?.asientos.map((a) => a.revierte_a).filter(Boolean));

  return (
    <Seccion
      id="ganancias"
      titulo="Ganancias de los repartidores"
      detalle="El libro contable: cada entrega y cada propina es un asiento que suma cero. Nada se edita; un error se compensa con una reversa."
      acciones={
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void cargar(desde, hasta);
          }}
        >
          <label className="flex flex-col text-xs font-semibold text-tinta-500">
            Desde
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="rounded-md border border-tinta-200 px-2 py-1.5 text-sm text-tinta-900" />
          </label>
          <label className="flex flex-col text-xs font-semibold text-tinta-500">
            Hasta
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="rounded-md border border-tinta-200 px-2 py-1.5 text-sm text-tinta-900" />
          </label>
          <button type="submit" className="rounded-md bg-tinta-900 px-3 py-2 text-sm font-semibold text-white transition hover:bg-tinta-700">
            Ver período
          </button>
        </form>
      }
    >
      <ErrorCarga mensaje={error} />
      {!reporte ? (
        <Cargando />
      ) : (
        <div className="flex flex-col gap-6">
          {reporte.cuadra ? (
            <p className="w-fit rounded-full bg-exito-50 px-3 py-1 text-sm font-bold text-exito-500">✓ El libro cuadra</p>
          ) : (
            <p role="alert" className="w-fit rounded-full bg-peligro-50 px-3 py-1 text-sm font-bold text-peligro-500">
              ✗ El libro no cuadra: la suma de los movimientos del período no da cero
            </p>
          )}

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['Envíos cobrados', reporte.totales.envios_centavos],
                ['Comisiones', reporte.totales.comisiones_centavos],
                ['Propinas', reporte.totales.propinas_centavos],
                ['Para repartidores', reporte.totales.a_repartidores_centavos],
              ] as const
            ).map(([etiqueta, monto]) => (
              <div key={etiqueta} className="rounded-md border border-tinta-100 p-3">
                <dt className="text-xs font-semibold uppercase tracking-wider text-tinta-500">{etiqueta}</dt>
                <dd className="mt-1 text-xl font-extrabold tabular-nums text-tinta-900">{formatearPrecio(monto)}</dd>
              </div>
            ))}
          </dl>

          {reporte.repartidores.length === 0 ? (
            <p className="text-sm text-tinta-500">Sin movimientos entre el {reporte.desde} y el {reporte.hasta}.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-tinta-500">
                  <th className="py-2">Repartidor</th>
                  <th className="py-2 text-right">Entregas</th>
                  <th className="py-2 text-right">Envíos</th>
                  <th className="py-2 text-right">Propinas</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tinta-100">
                {reporte.repartidores.map((r) => (
                  <tr key={r.repartidor_id} aria-label={`Repartidor #${idCorto(r.repartidor_id)}`}>
                    <td className="py-2 font-mono text-xs">#{idCorto(r.repartidor_id)}</td>
                    <td className="py-2 text-right tabular-nums">{r.entregas}</td>
                    <td className="py-2 text-right tabular-nums">{formatearPrecio(r.envios_centavos)}</td>
                    <td className="py-2 text-right tabular-nums">{formatearPrecio(r.propinas_centavos)}</td>
                    <td className="py-2 text-right font-bold tabular-nums text-tinta-900">{formatearPrecio(r.total_centavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reporte.asientos.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-bold text-tinta-900">Últimos asientos</h3>
              <ol className="divide-y divide-tinta-100">
                {reporte.asientos.map((a) => {
                  const revertido = revertidos.has(a.id);
                  return (
                    <li key={a.id} aria-label={`Asiento ${idCorto(a.id)}`} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5 text-sm">
                      <span className="w-28 shrink-0 text-xs text-tinta-500">{haceCuanto(a.creado_en)}</span>
                      <span className="w-40 shrink-0 font-bold text-tinta-900">
                        {a.revierte_a ? 'Reversa · ' : ''}
                        {a.tipo === 'ENTREGA' ? 'Entrega' : 'Propina'}
                        <span className="block font-mono text-[11px] font-normal text-tinta-500">pedido #{idCorto(a.pedido_id)}</span>
                      </span>
                      <span className="flex min-w-60 flex-1 flex-col gap-0.5">
                        {a.movimientos.map((m) => (
                          <span key={m.cuenta} className="flex justify-between gap-4 text-xs">
                            <span className="text-tinta-700">{nombreCuenta(m.cuenta)}</span>
                            <span className={`tabular-nums font-semibold ${m.monto_centavos < 0 ? 'text-peligro-500' : 'text-exito-500'}`}>{formatearPrecio(m.monto_centavos)}</span>
                          </span>
                        ))}
                        {a.motivo && <span className="text-xs italic text-tinta-500">“{a.motivo}”</span>}
                      </span>
                      {a.revierte_a ? null : revertido ? (
                        <span className="rounded-full bg-tinta-100 px-2 py-0.5 text-xs font-semibold text-tinta-500">Revertido</span>
                      ) : (
                        <button type="button" onClick={() => setARevertir(a)} className="rounded-md px-2.5 py-1 text-xs font-semibold text-peligro-500 transition hover:bg-peligro-50">
                          Revertir
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      )}
      {aRevertir && (
        <DialogoReversa
          api={api}
          asiento={aRevertir}
          alVencer={alVencer}
          alCerrar={() => setARevertir(null)}
          alRevertir={() => {
            setARevertir(null);
            void cargar(desde, hasta);
          }}
        />
      )}
    </Seccion>
  );
}

function DialogoReversa({ api, asiento, alVencer, alCerrar, alRevertir }: { api: Api; asiento: Asiento; alVencer: () => void; alCerrar: () => void; alRevertir: () => void }) {
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const puede = motivo.trim().length >= MOTIVO_MINIMO && !enviando;

  async function revertir() {
    setEnviando(true);
    setError(null);
    try {
      await api.revertirAsiento(asiento.id, motivo.trim());
      alRevertir();
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setError(err instanceof Error ? err.message : 'No se pudo anotar la reversa.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-tinta-900/40 p-4">
      <div role="dialog" aria-modal="true" aria-label={`Revertir el asiento ${idCorto(asiento.id)}`} className="w-full max-w-lg rounded-xl bg-white p-6 shadow-md">
        <h3 className="text-lg font-extrabold text-tinta-900">Revertir el asiento #{idCorto(asiento.id)}</h3>
        <p className="mt-1 text-sm text-tinta-500">
          El original no se toca: se anota otro asiento con los mismos movimientos y el signo al revés. Un asiento se revierte una sola vez.
        </p>
        <label className="mt-4 flex flex-col gap-1 text-sm font-semibold text-tinta-700">
          Motivo
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} rows={3} className="rounded-md border border-tinta-200 p-2 text-sm font-normal text-tinta-900" />
        </label>
        {error && (
          <p role="alert" className="mt-2 text-sm font-semibold text-peligro-500">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={alCerrar} className="rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
            Cancelar
          </button>
          <button type="button" onClick={() => void revertir()} disabled={!puede} className="rounded-md bg-peligro-500 px-3 py-2 text-sm font-semibold text-white transition disabled:opacity-40">
            Anotar la reversa
          </button>
        </div>
      </div>
    </div>
  );
}
