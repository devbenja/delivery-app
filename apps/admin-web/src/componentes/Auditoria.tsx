import { useCallback, useEffect, useState } from 'react';
import { SesionVencida, type Api, type EntradaAuditoria } from '../api';
import { haceCuanto, idCorto } from '../visual';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

const ACCIONES: Record<EntradaAuditoria['accion'], string> = {
  MENSAJE_REPROCESADO: 'Reprocesó',
  MENSAJE_DESCARTADO: 'Descartó',
};

/** El libro de actas: cada acción de un administrador, de la más nueva a la más vieja. Solo se lee. */
export function Auditoria({ api, alVencer, version }: { api: Api; alVencer: () => void; version: number }) {
  const [entradas, setEntradas] = useState<EntradaAuditoria[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(
    async (desde: string | null) => {
      try {
        const pagina = await api.auditoria(desde);
        setEntradas((previas) => (desde && previas ? [...previas, ...pagina.entradas] : pagina.entradas));
        setCursor(pagina.siguiente_cursor);
        setError(null);
      } catch (err) {
        if (err instanceof SesionVencida) return alVencer();
        setError('No se pudo cargar la auditoría.');
      }
    },
    [api, alVencer],
  );

  useEffect(() => {
    void cargar(null);
  }, [cargar, version]);

  return (
    <Seccion id="auditoria" titulo="Auditoría" detalle="Quién hizo qué, sobre qué y por qué. Nadie puede modificarla ni borrarla.">
      <ErrorCarga mensaje={error} />
      {!entradas ? (
        <Cargando />
      ) : entradas.length === 0 ? (
        <p className="text-sm text-tinta-500">Todavía no hay acciones registradas.</p>
      ) : (
        <ol className="divide-y divide-tinta-100">
          {entradas.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-sm">
              <span className="w-28 shrink-0 text-xs text-tinta-500">{haceCuanto(e.creado_en)}</span>
              <span className="font-bold text-tinta-900">{ACCIONES[e.accion] ?? e.accion}</span>
              <span className="font-mono text-xs text-tinta-700">{e.objetivo}</span>
              <span className="text-xs text-tinta-500">por #{idCorto(e.actor_id)}</span>
              {e.nota && <span className="basis-full pl-0 text-tinta-700 sm:basis-auto">{e.nota}</span>}
              {e.trace_id && <span className="ml-auto font-mono text-[11px] text-tinta-500" title="pnpm traza <trace_id>">{e.trace_id.slice(0, 12)}…</span>}
            </li>
          ))}
        </ol>
      )}
      {cursor && (
        <button type="button" onClick={() => void cargar(cursor)} className="mt-3 rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
          Cargar más
        </button>
      )}
    </Seccion>
  );
}
