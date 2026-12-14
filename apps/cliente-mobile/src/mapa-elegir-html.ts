// El mapa para elegir dónde se entrega: el pin está quieto en el centro y lo que se mueve es el mapa.
// La página avisa a la app con { tipo: 'punto', lat, lng } al soltar, y con { tipo: 'moviendo' } mientras tanto.
import { paginaDeMapa } from './mapa-html';
import type { Punto } from './seguimiento-socket';

export type MensajeDelMapa = { tipo: 'moviendo' } | { tipo: 'punto'; punto: Punto };

/** En el celular llega como texto (WebView) y en la web como objeto (postMessage). Lo que no se entiende, `null`. */
export function leerMensajeDelMapa(dato: unknown): MensajeDelMapa | null {
  let m: unknown = dato;
  if (typeof dato === 'string') {
    try {
      m = JSON.parse(dato);
    } catch {
      return null;
    }
  }
  if (typeof m !== 'object' || m === null) return null;
  const { tipo, lat, lng } = m as Record<string, unknown>;
  if (tipo === 'moviendo') return { tipo };
  if (tipo !== 'punto' || typeof lat !== 'number' || typeof lng !== 'number') return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { tipo, punto: { lat, lng } } : null;
}

export function mapaElegirHtml(inicio: Punto): string {
  return paginaDeMapa({
    estilo: `#pin{position:absolute;left:50%;top:50%;width:44px;height:56px;margin:-54px 0 0 -22px;pointer-events:none;transition:transform .15s;filter:drop-shadow(0 4px 4px rgba(0,0,0,.35))}
#sombra{position:absolute;left:50%;top:50%;width:10px;height:6px;margin:-3px 0 0 -5px;border-radius:50%;background:rgba(0,0,0,.4);pointer-events:none}
.moviendo #pin{transform:translateY(-10px)}`,
    cuerpo: `<div id="sombra"></div>
<svg id="pin" viewBox="0 0 44 56" aria-hidden="true"><path d="M22 54C22 54 41 34 41 21A19 19 0 1 0 3 21C3 34 22 54 22 54Z" fill="#FF5A1F" stroke="#fff" stroke-width="3"/><circle cx="22" cy="21" r="7" fill="#fff"/></svg>`,
    centro: inicio,
    zoom: 16,
    creditos: 'bottom-right',
    script: `
  function avisar(m) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m));
    else window.parent.postMessage(m, '*');
  }
  function soltar() {
    const c = mapa.getCenter();
    document.body.classList.remove('moviendo');
    avisar({ tipo: 'punto', lat: c.lat, lng: c.lng });
  }
  mapa.on('movestart', () => {
    document.body.classList.add('moviendo');
    avisar({ tipo: 'moviendo' });
  });
  mapa.on('moveend', soltar);
  mapa.on('load', () => {
    window.actualizar = (p) => p && mapa.flyTo({ center: [p.lng, p.lat], zoom: 17, duration: 800 });
    if (window.__pendiente) window.actualizar(window.__pendiente);
    else soltar();
    document.body.dataset.listo = 'si';
  });`,
  });
}
