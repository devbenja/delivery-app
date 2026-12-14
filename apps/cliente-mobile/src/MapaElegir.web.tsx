// El mapa para elegir el punto de entrega en la versión web: la misma página dentro de un iframe.
import { createElement, useEffect, useMemo, useRef } from 'react';
import type { PropsMapaElegir } from './MapaElegir';
import { leerMensajeDelMapa, mapaElegirHtml } from './mapa-elegir-html';

export default function MapaElegir({ inicio, irA, alMensaje }: PropsMapaElegir) {
  const html = useMemo(() => mapaElegirHtml(inicio), []); // eslint-disable-line react-hooks/exhaustive-deps
  const marco = useRef<HTMLIFrameElement | null>(null);
  const avisar = useRef(alMensaje);
  avisar.current = alMensaje;

  useEffect(() => {
    const oir = (ev: MessageEvent) => {
      // Solo se le hace caso a nuestro mapa, no a cualquier ventana.
      if (!marco.current || ev.source !== marco.current.contentWindow) return;
      const m = leerMensajeDelMapa(ev.data);
      if (m) avisar.current(m);
    };
    window.addEventListener('message', oir);
    return () => window.removeEventListener('message', oir);
  }, []);

  useEffect(() => {
    if (irA) marco.current?.contentWindow?.postMessage({ tipo: 'actualizar-mapa', datos: irA }, '*');
  }, [irA]);

  return createElement('iframe', { ref: marco, srcDoc: html, title: 'Mapa para elegir la dirección', style: { border: 0, width: '100%', height: '100%' } });
}
