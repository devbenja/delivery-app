// La página del mapa de repartidores (MapLibre GL + calles de OpenStreetMap), dentro de un iframe.
// Es la misma técnica que el mapa de seguimiento de la app del cliente: el panel le manda los datos con
// postMessage y el mapa solo dibuja; no habla con el servidor ni ve el token.
import type { Conectado } from './api';

/** Versión fija de MapLibre y su huella (SRI): si el CDN sirviera otro archivo, el navegador no lo ejecuta. */
const MAPLIBRE = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.21.0/dist';
const SRI_JS = 'sha384-WjYP49XXainFWgjVvmNPQTymOSyf+IjkeoWzDZrDDU6YMJBCcKfn6nwpRILu29/I';
const SRI_CSS = 'sha384-S+OnE5M4U3Qc2nR0RgljGrVs06xqfRg8L7uFk/pOF5+sRuSDG4oKkqKZmFrx7w09';

/** Lo que dibuja el mapa: un punto por repartidor (verde libre, naranja ocupado). */
export interface PuntoMapa {
  id: string;
  lat: number;
  lng: number;
  ocupado: boolean;
  titulo: string;
}

export const aPuntos = (repartidores: Conectado[]): PuntoMapa[] =>
  repartidores.map((r) => ({
    id: r.repartidor_id,
    lat: r.lat,
    lng: r.lng,
    ocupado: r.ocupado,
    titulo: r.ocupado ? `Repartidor ${r.repartidor_id.slice(0, 8)} · con un pedido` : `Repartidor ${r.repartidor_id.slice(0, 8)} · libre`,
  }));

export function mapaHtml(): string {
  const importMap = JSON.stringify({
    imports: { 'maplibre-gl': `${MAPLIBRE}/maplibre-gl.mjs` },
    integrity: { [`${MAPLIBRE}/maplibre-gl.mjs`]: SRI_JS },
  });
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="${MAPLIBRE}/maplibre-gl.css" integrity="${SRI_CSS}" crossorigin="anonymous" />
<style>html,body,#mapa{margin:0;height:100%;width:100%;background:#e5e7eb}
.punto{width:16px;height:16px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
.libre{background:#15a34a}.ocupado{background:#ff5a1f}</style>
<script type="importmap">${importMap}</script>
</head>
<body>
<div id="mapa"></div>
<script>
  window.__pendiente = null;
  window.actualizar = function (puntos) { window.__pendiente = puntos; };
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (d && d.tipo === 'repartidores') window.actualizar(d.puntos);
  });
</script>
<script type="module">
  import * as maplibregl from 'maplibre-gl';

  const mapa = new maplibregl.Map({
    container: 'mapa',
    style: {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          maxzoom: 19,
          attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap contributors</a>',
        },
      },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    },
    center: [-86.2514, 12.1364], // Managua
    zoom: 12,
  });

  const marcas = new Map();
  let encuadrado = false;

  function dibujar(puntos) {
    if (!Array.isArray(puntos)) return;
    const vivos = new Set();
    for (const p of puntos) {
      vivos.add(p.id);
      let m = marcas.get(p.id);
      if (!m) {
        const el = document.createElement('div');
        m = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(mapa);
        marcas.set(p.id, m);
      }
      const el = m.getElement();
      el.className = 'punto ' + (p.ocupado ? 'ocupado' : 'libre');
      el.title = p.titulo; // textContent/title: nunca HTML que venga de afuera
      m.setLngLat([p.lng, p.lat]);
    }
    for (const [id, m] of marcas) if (!vivos.has(id)) { m.remove(); marcas.delete(id); }
    // Encuadra solo la primera vez que hay repartidores: después se puede mover el mapa sin que salte.
    if (!encuadrado && puntos.length) {
      encuadrado = true;
      const b = new maplibregl.LngLatBounds();
      for (const p of puntos) b.extend([p.lng, p.lat]);
      mapa.fitBounds(b, { padding: 60, maxZoom: 15, duration: 0 });
    }
  }

  mapa.on('load', () => {
    window.actualizar = dibujar;
    dibujar(window.__pendiente);
    document.body.dataset.listo = 'si';
  });
</script>
</body>
</html>`;
}
