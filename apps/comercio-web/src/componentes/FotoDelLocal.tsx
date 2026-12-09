import { useEffect, useState } from 'react';
import { SesionVencida, type Api, type Foto } from '../api';
import { subirFoto } from '../fotos';
import { iniciales, tonoDe } from '../visual';
import { IconoAlerta, IconoCamara } from './Iconos';

interface Props {
  api: Api;
  comercioId: string;
  nombre: string;
  alVencer: () => void;
}

/** La foto del local (Fase 18): la portada que ven los clientes en la lista de comercios. */
export function FotoDelLocal({ api, comercioId, nombre, alVencer }: Props) {
  const [foto, setFoto] = useState<Foto | null | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leer = () => api.fotosDeComercios().then((lista) => setFoto(lista.find((c) => c.comercio_id === comercioId)?.foto ?? null));

  useEffect(() => {
    leer().catch(() => setFoto(null));
    // Solo al entrar: después, cada cambio vuelve a leerla.
  }, [api, comercioId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function hacer(accion: () => Promise<void>) {
    setOcupado(true);
    setError(null);
    try {
      await accion();
      await leer();
    } catch (err) {
      if (err instanceof SesionVencida) alVencer();
      else setError(err instanceof Error ? err.message : 'Algo salió mal.');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section aria-labelledby="foto-local-titulo" className="overflow-hidden rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="border-b border-tinta-200 px-5 py-4">
        <h2 id="foto-local-titulo" className="text-lg font-bold text-tinta-900">
          Foto del local
        </h2>
        <p className="text-sm text-tinta-500">La ven los clientes en la lista de comercios. Mejor horizontal.</p>
      </div>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <div className={`grid h-32 w-full shrink-0 place-items-center overflow-hidden rounded-md sm:w-56 ${ocupado ? 'animate-pulse' : ''}`} style={{ backgroundColor: tonoDe(nombre) }}>
          {foto ? (
            <img src={foto.url} alt={`Foto de ${nombre}`} className="h-full w-full object-cover" />
          ) : (
            <span className="text-3xl font-bold text-tinta-700" aria-hidden="true">
              {iniciales(nombre)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-md bg-marca-500 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-marca-600 focus-within:ring-4 focus-within:ring-marca-100 ${ocupado ? 'pointer-events-none opacity-60' : ''}`}>
            <IconoCamara tamano={17} />
            {ocupado ? 'Subiendo…' : foto ? 'Cambiar foto' : 'Elegir foto'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label={foto ? 'Cambiar la foto del local' : 'Elegir la foto del local'}
              disabled={ocupado}
              className="sr-only"
              onChange={(e) => {
                const archivo = e.target.files?.[0];
                e.target.value = '';
                if (archivo) void hacer(() => subirFoto(api, { comercio: true }, archivo));
              }}
            />
          </label>
          {foto && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void hacer(() => api.quitarFotoComercio())}
              className="rounded-md px-4 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100 disabled:opacity-50"
            >
              Quitar
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mx-5 mb-5 flex items-start gap-2 rounded-sm bg-peligro-50 px-3 py-2.5 text-sm font-medium text-peligro-500">
          <IconoAlerta tamano={17} className="mt-px shrink-0" />
          {error}
        </p>
      )}
    </section>
  );
}
