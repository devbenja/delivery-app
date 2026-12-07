import { useEffect, useMemo, useRef } from 'react';
import type { Api } from '../api';
import { aPuntos, mapaHtml } from '../mapa-html';
import { useCarga } from '../usar-carga';
import { ErrorCarga, Seccion } from './Seccion';

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function Repartidores({ api, alVencer }: { api: Api; alVencer: () => void }) {
  const { datos, error } = useCarga(() => api.conectados(), alVencer, { cadaMs: 10_000 });
  const html = useMemo(() => mapaHtml(), []);
  const marco = useRef<HTMLIFrameElement | null>(null);
  const puntos = useMemo(() => aPuntos(datos ?? []), [datos]);
  const mandar = () => marco.current?.contentWindow?.postMessage({ tipo: 'repartidores', puntos }, '*');

  // El mapa vive en un iframe: los datos viajan con postMessage (el mapa nunca ve el token).
  useEffect(mandar, [puntos]);

  const ocupados = datos?.filter((r) => r.ocupado).length ?? 0;
  return (
    <Seccion id="repartidores" titulo="Repartidores conectados" detalle="Los que mandaron su ubicación en los últimos minutos. Se actualiza cada 10 segundos.">
      <ErrorCarga mensaje={error} />
      {datos && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {datos.length === 0 ? (
            <span className="text-tinta-500">Ningún repartidor conectado ahora</span>
          ) : (
            <>
              <span className="font-bold text-tinta-900">{plural(datos.length, 'conectado', 'conectados')}</span>
              <span className="flex items-center gap-1.5 rounded-full bg-exito-50 px-2.5 py-0.5 text-xs font-bold text-exito-500">
                <span className="h-2 w-2 rounded-full bg-exito-500" aria-hidden="true" />
                <span>{plural(datos.length - ocupados, 'libre', 'libres')}</span>
              </span>
              <span className="flex items-center gap-1.5 rounded-full bg-marca-50 px-2.5 py-0.5 text-xs font-bold text-marca-700">
                <span className="h-2 w-2 rounded-full bg-marca-500" aria-hidden="true" />
                <span>{plural(ocupados, 'con pedido', 'con pedido')}</span>
              </span>
            </>
          )}
        </div>
      )}
      <iframe ref={marco} srcDoc={html} title="Mapa de repartidores" onLoad={mandar} className="h-80 w-full rounded-md border-0 bg-tinta-100" />
    </Seccion>
  );
}
