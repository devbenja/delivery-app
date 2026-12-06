// Mapa en la versión web: la página del mapa dentro de un iframe; los datos viajan con postMessage.
import { createElement, useEffect, useMemo, useRef } from 'react';
import { mapaHtml, type DatosMapa } from './mapa-html';

export default function Mapa({ datos }: { datos: DatosMapa }) {
  const html = useMemo(() => mapaHtml(), []);
  const marco = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    marco.current?.contentWindow?.postMessage({ tipo: 'actualizar-mapa', datos }, '*');
  }, [datos]);

  return createElement('iframe', {
    ref: marco,
    srcDoc: html,
    title: 'Mapa del pedido',
    // Al terminar de cargar, se le manda el último dato (los anteriores pudieron llegar antes de tiempo).
    onLoad: () => marco.current?.contentWindow?.postMessage({ tipo: 'actualizar-mapa', datos }, '*'),
    style: { border: 0, width: '100%', height: '100%', borderRadius: 14 },
  });
}
