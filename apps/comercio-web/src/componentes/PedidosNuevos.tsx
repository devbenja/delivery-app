import { useEffect, useRef, useState } from 'react';
import { sonarAlerta } from '../alerta';
import { SesionVencida, type Api, type Aviso } from '../api';
import { IconoAlerta, IconoCampana, IconoCheck, IconoReloj } from './Iconos';

/** Cada cuánto se pregunta al gateway si hay avisos nuevos ("polling"). */
export const INTERVALO_MS = 5_000;

interface Props {
  api: Api;
  alVencer: () => void;
  /** Cuántos avisos quedan sin atender, para el resumen del panel. */
  alCambiar?: (noLeidas: number) => void;
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit' });

export function PedidosNuevos({ api, alVencer, alCambiar }: Props) {
  const [avisos, setAvisos] = useState<Aviso[] | null>(null);
  const [noLeidas, setNoLeidas] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Ids que ya se mostraron: solo suena si aparece uno que no estaba.
  const vistos = useRef(new Set<string>());
  // alVencer cambia en cada render del padre; guardarlo en una ref evita reiniciar el polling por eso.
  const alVencerRef = useRef(alVencer);
  useEffect(() => {
    alVencerRef.current = alVencer;
  }, [alVencer]);

  useEffect(() => {
    if (avisos !== null) alCambiar?.(noLeidas);
  }, [avisos, noLeidas, alCambiar]);

  useEffect(() => {
    let activo = true;
    let proxima: ReturnType<typeof setTimeout> | undefined;

    // Se agenda la próxima consulta recién cuando termina la anterior: si el gateway tarda,
    // las consultas no se amontonan.
    async function consultar() {
      try {
        const { notificaciones, no_leidas } = await api.avisosNoLeidos();
        if (!activo) return;
        const hayNuevos = notificaciones.some((a) => !vistos.current.has(a.id));
        notificaciones.forEach((a) => vistos.current.add(a.id));
        if (hayNuevos) sonarAlerta();
        setAvisos(notificaciones);
        setNoLeidas(no_leidas);
        setError(null);
      } catch (err) {
        if (!activo) return;
        if (err instanceof SesionVencida) return alVencerRef.current();
        setError('No se pudieron consultar los pedidos. Se reintenta solo.');
      }
      if (activo) proxima = setTimeout(consultar, INTERVALO_MS);
    }

    void consultar();
    return () => {
      activo = false;
      clearTimeout(proxima);
    };
  }, [api]);

  async function entendido(aviso: Aviso) {
    try {
      await api.marcarLeido(aviso.id);
      setAvisos((actuales) => actuales?.filter((a) => a.id !== aviso.id) ?? null);
      setNoLeidas((n) => Math.max(0, n - 1));
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setError('No se pudo marcar el aviso. Prueba de nuevo.');
    }
  }

  return (
    <section aria-labelledby="pedidos-nuevos-titulo" className="overflow-hidden rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-tinta-200 px-5 py-4">
        <h2 id="pedidos-nuevos-titulo" className="flex items-center gap-2 text-lg font-bold text-tinta-900">
          Pedidos nuevos{' '}
          <span
            className={`rounded-full px-2 py-0.5 text-sm font-bold tabular-nums ${noLeidas > 0 ? 'bg-marca-500 text-white' : 'bg-tinta-100 text-tinta-500'}`}
          >
            ({noLeidas})
          </span>
        </h2>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-exito-500">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-exito-500 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-exito-500" />
          </span>
          En vivo
        </span>
      </div>

      {error && (
        <p role="status" className="mx-5 mt-4 flex items-start gap-2 rounded-sm bg-aviso-50 px-3 py-2.5 text-sm font-medium text-aviso-500">
          <IconoAlerta tamano={17} className="mt-px shrink-0" />
          {error}
        </p>
      )}

      {avisos === null && !error && (
        <div className="flex flex-col gap-3 p-5" aria-label="Cargando">
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-md bg-tinta-100" />
          ))}
        </div>
      )}

      {avisos?.length === 0 && (
        <div className="flex flex-col items-center px-6 py-12 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-tinta-100 text-tinta-500">
            <IconoCampana tamano={26} />
          </span>
          <p className="mt-4 font-bold text-tinta-900">No hay pedidos nuevos</p>
          <p className="mt-1 max-w-[16rem] text-sm text-tinta-500">Cuando un cliente pague, el pedido aparece aquí y suena una alerta.</p>
        </div>
      )}

      {avisos && avisos.length > 0 && (
        <ul className="flex max-h-[34rem] flex-col gap-3 overflow-y-auto p-4">
          {avisos.map((aviso) => (
            <li key={aviso.id} className="rounded-md border border-marca-100 bg-marca-50/60 p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-marca-500 text-white shadow-sm">
                  <IconoCampana tamano={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-bold text-tinta-900">{aviso.titulo}</p>
                    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-tinta-500">
                      <IconoReloj tamano={13} />
                      {hora(aviso.creado_en)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-tinta-700">{aviso.mensaje}</p>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="rounded-sm bg-white px-2 py-1 font-mono text-xs font-semibold text-tinta-500 ring-1 ring-tinta-200">
                      #{aviso.pedido_id.slice(0, 8)}
                    </span>
                    <button
                      onClick={() => void entendido(aviso)}
                      className="flex items-center gap-1.5 rounded-md bg-marca-500 px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-marca-600"
                    >
                      <IconoCheck tamano={16} />
                      Entendido
                    </button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
