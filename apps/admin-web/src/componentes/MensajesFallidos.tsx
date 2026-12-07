import { useCallback, useEffect, useState } from 'react';
import { ErrorApi, SesionVencida, type Api, type EstadoMensaje, type MensajeFallido, type MotivoFalla, type PaginaMensajes } from '../api';
import { haceCuanto } from '../visual';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

const MOTIVOS: Record<MotivoFalla, string> = {
  JSON_INVALIDO: 'JSON inválido',
  EVENTO_DESCONOCIDO: 'Evento desconocido',
  FUERA_DE_CONTRATO: 'Fuera de contrato',
  REINTENTOS_AGOTADOS: 'Reintentos agotados',
  DESCONOCIDO: 'Sin motivo',
};

const ESTADOS: [EstadoMensaje, string][] = [
  ['PENDIENTE', 'Pendientes'],
  ['REPROCESADO', 'Reprocesados'],
  ['DESCARTADO', 'Descartados'],
];

interface Props {
  api: Api;
  alVencer: () => void;
  /** Se reprocesó o descartó un mensaje (hay una línea nueva en la auditoría). */
  alResolver: () => void;
}

/**
 * La oficina de cartas sin destino (Fase 16): los mensajes que ningún consumidor pudo procesar, con la nota
 * del motivo. El administrador decide si la carta se reenvía (reprocesar) o se archiva para siempre (descartar).
 */
export function MensajesFallidos({ api, alVencer, alResolver }: Props) {
  const [estado, setEstado] = useState<EstadoMensaje>('PENDIENTE');
  const [cola, setCola] = useState<string | null>(null);
  const [pagina, setPagina] = useState<PaginaMensajes | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);

  const cargar = useCallback(
    async (desde: string | null = null) => {
      try {
        const nueva = await api.mensajesFallidos({ estado, cola, cursor: desde });
        setPagina((previa) => (desde && previa ? { ...nueva, mensajes: [...previa.mensajes, ...nueva.mensajes] } : nueva));
        setCursor(nueva.siguiente_cursor);
        setError(null);
      } catch (err) {
        if (err instanceof SesionVencida) return alVencer();
        setError('No se pudieron cargar los mensajes fallidos.');
      }
    },
    [api, alVencer, estado, cola],
  );

  useEffect(() => {
    void cargar();
    const timer = setInterval(() => void cargar(), 30_000);
    return () => clearInterval(timer);
  }, [cargar]);

  function alTerminar(texto: string, { cambio }: { cambio: boolean }) {
    setAbierto(null);
    setAviso(texto);
    if (cambio) alResolver();
    void cargar();
  }

  const colas = Object.entries(pagina?.pendientes_por_cola ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const totalPendientes = colas.reduce((s, [, n]) => s + n, 0);
  const chip = (activo: boolean) =>
    `rounded-full px-3 py-1 text-xs font-bold transition ${activo ? 'bg-tinta-900 text-white' : 'bg-tinta-100 text-tinta-700 hover:bg-tinta-200'}`;

  return (
    <Seccion
      id="mensajes"
      titulo="Mensajes fallidos"
      detalle={pagina ? `${totalPendientes} pendientes en las Dead Letter Queues` : undefined}
      acciones={
        <div className="flex gap-1" role="group" aria-label="Estado">
          {ESTADOS.map(([e, texto]) => (
            <button key={e} type="button" aria-pressed={estado === e} onClick={() => setEstado(e)} className={chip(estado === e)}>
              {texto}
            </button>
          ))}
        </div>
      }
    >
      <ErrorCarga mensaje={error} />
      {aviso && (
        <p role="status" className="mb-3 rounded-sm bg-info-50 px-3.5 py-2.5 text-sm font-semibold text-info-500">
          {aviso}
        </p>
      )}
      {colas.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Colas">
          <button type="button" aria-pressed={cola === null} onClick={() => setCola(null)} className={chip(cola === null)}>
            Todas
          </button>
          {colas.map(([c, n]) => (
            <button key={c} type="button" aria-pressed={cola === c} onClick={() => setCola(c)} className={chip(cola === c)}>
              {c} ({n})
            </button>
          ))}
        </div>
      )}
      {!pagina ? (
        <Cargando />
      ) : pagina.mensajes.length === 0 ? (
        <p className="text-sm text-tinta-500">{estado === 'PENDIENTE' ? 'No hay mensajes pendientes. Todo fluye.' : 'No hay mensajes en este estado.'}</p>
      ) : (
        <ul className="divide-y divide-tinta-100">
          {pagina.mensajes.map((m) => (
            <li key={m.id} aria-label={`Mensaje de ${m.cola_origen}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
              <span className="min-w-0 flex-1">
                <span className="block font-mono text-sm font-semibold text-tinta-900">{m.cola_origen}</span>
                <span className="block truncate text-xs text-tinta-500">
                  {m.event_type ?? '(sin event_type)'} · {haceCuanto(m.fallo_en)}
                  {m.error ? ` · ${m.error}` : ''}
                </span>
              </span>
              <span className="rounded-full bg-peligro-50 px-2.5 py-0.5 text-xs font-bold text-peligro-500">{MOTIVOS[m.motivo] ?? m.motivo}</span>
              <button type="button" onClick={() => setAbierto(m.id)} className="rounded-md border border-tinta-300 px-3 py-1.5 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
                Ver detalle
              </button>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <button type="button" onClick={() => void cargar(cursor)} className="mt-3 rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
          Cargar más
        </button>
      )}
      {abierto && <Detalle api={api} id={abierto} alVencer={alVencer} alCerrar={() => setAbierto(null)} alTerminar={alTerminar} />}
    </Seccion>
  );
}

function Detalle({
  api,
  id,
  alVencer,
  alCerrar,
  alTerminar,
}: {
  api: Api;
  id: string;
  alVencer: () => void;
  alCerrar: () => void;
  alTerminar: (texto: string, opciones: { cambio: boolean }) => void;
}) {
  const [m, setM] = useState<MensajeFallido | null>(null);
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api.mensajeFallido(id).then(setM, (err) => (err instanceof SesionVencida ? alVencer() : setError('No se pudo cargar el mensaje.')));
  }, [api, id, alVencer]);

  async function resolver(accion: 'reprocesar' | 'descartar') {
    setEnviando(true);
    setError(null);
    try {
      const notaFinal = nota.trim();
      if (accion === 'reprocesar') {
        const r = await api.reprocesar(id, notaFinal || undefined);
        alTerminar(`Mensaje reprocesado: volvió a ${r.cola_origen}.`, { cambio: true });
      } else {
        await api.descartar(id, notaFinal);
        alTerminar('Mensaje descartado.', { cambio: true });
      }
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      if (err instanceof ErrorApi && err.status === 409) return alTerminar('Otro administrador ya lo resolvió.', { cambio: false });
      setError(err instanceof ErrorApi ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setEnviando(false);
    }
  }

  const puedeDescartar = nota.trim().length >= 3 && !enviando;
  const pendiente = m?.estado === 'PENDIENTE';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-tinta-900/40 p-4">
      <div role="dialog" aria-modal="true" aria-label={m ? `Mensaje de ${m.cola_origen}` : 'Mensaje fallido'} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-md">
        {!m ? (
          error ? <p role="alert" className="text-sm font-semibold text-peligro-500">{error}</p> : <Cargando />
        ) : (
          <>
            <h3 className="font-mono text-lg font-bold text-tinta-900">{m.cola_origen}</h3>
            <p className="text-sm text-tinta-500">
              {m.event_type ?? '(sin event_type)'} · {MOTIVOS[m.motivo] ?? m.motivo} · {m.estado}
            </p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="font-semibold text-tinta-500">Error</dt>
              <dd className="break-words text-tinta-900">{m.error ?? '—'}</dd>
              <dt className="font-semibold text-tinta-500">Intentos</dt>
              <dd className="text-tinta-900">{m.intentos}</dd>
              <dt className="font-semibold text-tinta-500">Falló</dt>
              <dd className="text-tinta-900">{haceCuanto(m.fallo_en)}</dd>
              {m.event_id && (
                <>
                  <dt className="font-semibold text-tinta-500">event_id</dt>
                  <dd className="font-mono text-xs text-tinta-900">{m.event_id}</dd>
                </>
              )}
            </dl>
            <p className="mt-4 text-sm font-semibold text-tinta-500">Contenido</p>
            {/* Como texto: el contenido viene de afuera y puede ser cualquier cosa (justamente por eso falló). */}
            <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md bg-tinta-100 p-3 font-mono text-xs text-tinta-900">{m.contenido}</pre>

            {pendiente && m.motivo !== 'REINTENTOS_AGOTADOS' && m.motivo !== 'DESCONOCIDO' && (
              <p className="mt-4 rounded-sm bg-aviso-50 px-3.5 py-2.5 text-sm text-aviso-500">
                Este mensaje no falló por algo pasajero: reprocesarlo tal cual lo devolverá aquí. Reprocésalo solo si ya se corrigió el
                servicio que lo recibe; si el problema es el mensaje, descártalo.
              </p>
            )}
            {pendiente && (
              <label className="mt-4 flex flex-col gap-1.5 text-sm font-semibold text-tinta-700">
                Nota (queda en la auditoría)
                <textarea
                  value={nota}
                  maxLength={500}
                  rows={2}
                  onChange={(e) => setNota(e.target.value)}
                  placeholder="Por qué lo reprocesas o descartas (para descartar es obligatoria)"
                  className="rounded-sm border border-tinta-300 px-3 py-2 font-normal text-tinta-900 focus:border-marca-500 focus:outline-none focus:ring-4 focus:ring-marca-100"
                />
              </label>
            )}
            {error && (
              <p role="alert" className="mt-3 rounded-sm bg-peligro-50 px-3.5 py-2.5 text-sm font-semibold text-peligro-500">
                {error}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={alCerrar} className="rounded-md px-4 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
                Cerrar
              </button>
              {pendiente && (
                <>
                  <button
                    type="button"
                    disabled={!puedeDescartar}
                    onClick={() => void resolver('descartar')}
                    className="rounded-md border border-peligro-500 px-4 py-2 text-sm font-bold text-peligro-500 transition hover:bg-peligro-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => void resolver('reprocesar')}
                    className="rounded-md bg-tinta-900 px-4 py-2 text-sm font-bold text-white transition hover:bg-tinta-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Reprocesar
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
