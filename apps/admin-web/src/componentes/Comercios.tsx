import { useCallback } from 'react';
import type { Api } from '../api';
import { useCarga } from '../usar-carga';
import { iniciales, tonoDe } from '../visual';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

type Situacion = 'abierto' | 'cerrado' | 'sin-horario';
const SITUACION: Record<Situacion, { texto: string; tono: string }> = {
  abierto: { texto: 'Abierto', tono: 'bg-exito-50 text-exito-500' },
  cerrado: { texto: 'Cerrado', tono: 'bg-tinta-100 text-tinta-700' },
  'sin-horario': { texto: 'Sin horario', tono: 'bg-aviso-50 text-aviso-500' },
};

export function Comercios({ api, alVencer }: { api: Api; alVencer: () => void }) {
  const cargar = useCallback(async () => {
    const [comercios, horarios] = await Promise.all([api.comercios(), api.horarios()]);
    const abiertos = new Map(horarios.map((h) => [h.comercio_id, h.abierto_ahora]));
    return comercios.map((c) => ({
      ...c,
      situacion: (abiertos.has(c.id) ? (abiertos.get(c.id) ? 'abierto' : 'cerrado') : 'sin-horario') as Situacion,
    }));
  }, [api]);
  const { datos, error } = useCarga(cargar, alVencer, { cadaMs: 60_000 });
  const abiertos = datos?.filter((c) => c.situacion === 'abierto').length ?? 0;

  return (
    <Seccion id="comercios" titulo="Comercios" detalle={datos ? `${abiertos} de ${datos.length} abiertos ahora` : undefined}>
      <ErrorCarga mensaje={error} />
      {!datos ? (
        <Cargando />
      ) : datos.length === 0 ? (
        <p className="text-sm text-tinta-500">Todavía no hay comercios registrados.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {datos.map((c) => (
            <li key={c.id} aria-label={c.nombre} className="flex items-center gap-3 rounded-md border border-tinta-200 p-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md text-sm font-bold text-tinta-900" style={{ backgroundColor: tonoDe(c.nombre) }} aria-hidden="true">
                {iniciales(c.nombre)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-tinta-900">{c.nombre}</span>
                <span className="block truncate text-xs text-tinta-500">{c.email}</span>
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${SITUACION[c.situacion].tono}`}>{SITUACION[c.situacion].texto}</span>
            </li>
          ))}
        </ul>
      )}
    </Seccion>
  );
}
