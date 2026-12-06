import { useEffect, useRef, useState } from 'react';
import { sonarAlerta } from '../alerta';
import { SesionVencida, type Api, type Aviso } from '../api';

/** Cada cuánto se pregunta al gateway si hay avisos nuevos ("polling"). */
export const INTERVALO_MS = 5_000;

interface Props {
  api: Api;
  alVencer: () => void;
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit' });

export function PedidosNuevos({ api, alVencer }: Props) {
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
    <section aria-labelledby="pedidos-nuevos-titulo" className="rounded-2xl bg-white p-5 shadow">
      <h2 id="pedidos-nuevos-titulo" className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-800">
        Pedidos nuevos <span className={noLeidas > 0 ? 'text-orange-600' : 'text-slate-400'}>({noLeidas})</span>
      </h2>
      {error && (
        <p role="status" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {error}
        </p>
      )}
      {avisos === null && !error && <p className="text-sm text-slate-500">Cargando…</p>}
      {avisos?.length === 0 && <p className="text-sm text-slate-500">No hay pedidos nuevos</p>}
      <ul className="flex flex-col gap-3">
        {avisos?.map((aviso) => (
          <li key={aviso.id} className="rounded-xl border-l-4 border-orange-500 bg-orange-50 p-3">
            <p className="font-semibold text-slate-800">
              {aviso.titulo} <span className="text-xs font-normal text-slate-500">· {hora(aviso.creado_en)}</span>
            </p>
            <p className="text-sm text-slate-700">{aviso.mensaje}</p>
            <p className="text-xs text-slate-400">Pedido {aviso.pedido_id.slice(0, 8)}</p>
            <button
              onClick={() => void entendido(aviso)}
              className="mt-2 rounded-lg bg-orange-600 px-3 py-1 text-sm font-semibold text-white hover:bg-orange-700"
            >
              Entendido
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
