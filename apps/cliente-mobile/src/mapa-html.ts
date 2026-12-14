// La página del mapa (MapLibre GL + calles de OpenStreetMap). La misma página se usa en web (iframe)
// y en el celular (WebView): así hay un solo mapa que mantener.
// La app le manda datos con `actualizar({ repartidor, entrega })`; el mapa solo dibuja, no habla con el servidor.
import type { Punto } from './seguimiento-socket';

export interface DatosMapa {
  repartidor: Punto | null;
  entrega: Punto;
}

/** Versión fija de MapLibre y su huella (SRI): si el CDN sirviera otro archivo, el navegador no lo ejecuta. */
const MAPLIBRE = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.21.0/dist';
const SRI_JS = 'sha384-WjYP49XXainFWgjVvmNPQTymOSyf+IjkeoWzDZrDDU6YMJBCcKfn6nwpRILu29/I';
const SRI_CSS = 'sha384-S+OnE5M4U3Qc2nR0RgljGrVs06xqfRg8L7uFk/pOF5+sRuSDG4oKkqKZmFrx7w09';

/** La página de un mapa: carga MapLibre y las calles, y deja `mapa` listo para el `script` de cada uso. */
export function paginaDeMapa({
  estilo,
  cuerpo = '',
  centro,
  zoom,
  creditos,
  script,
}: {
  estilo: string;
  cuerpo?: string;
  centro: Punto;
  zoom: number;
  creditos: 'top-right' | 'bottom-right';
  script: string;
}): string {
  const importMap = JSON.stringify({
    imports: { 'maplibre-gl': `${MAPLIBRE}/maplibre-gl.mjs` },
    integrity: { [`${MAPLIBRE}/maplibre-gl.mjs`]: SRI_JS },
  });
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<link rel="stylesheet" href="${MAPLIBRE}/maplibre-gl.css" integrity="${SRI_CSS}" crossorigin="anonymous" />
<style>html,body,#mapa{margin:0;height:100%;width:100%;background:#e5e7eb}
${estilo}</style>
<script type="importmap">${importMap}</script>
</head>
<body>
<div id="mapa"></div>
${cuerpo}
<script>
  // Hasta que el mapa cargue, se guarda el último dato recibido.
  window.__pendiente = null;
  window.actualizar = function (datos) { window.__pendiente = datos; };
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (d && d.tipo === 'actualizar-mapa') window.actualizar(d.datos);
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
    center: [${centro.lng}, ${centro.lat}],
    zoom: ${zoom},
    attributionControl: false,
  });
  // El crédito a OpenStreetMap es obligatorio: va donde la app no lo tape.
  mapa.addControl(new maplibregl.AttributionControl({ compact: true }), '${creditos}');
${script}
</script>
</body>
</html>`;
}

/** El mapa del seguimiento: la casa y la moto. */
export function mapaHtml(): string {
  return paginaDeMapa({
    estilo: `.maplibregl-ctrl-top-right{top:16%}
.marca{font-size:28px;line-height:1;filter:drop-shadow(0 2px 2px rgba(0,0,0,.4))}`,
    centro: { lat: 12.1364, lng: -86.2514 }, // Managua
    zoom: 13,
    creditos: 'top-right', // abajo lo taparía la hoja del pedido
    script: `
  function marca(texto, titulo) {
    const el = document.createElement('div');
    el.className = 'marca';
    el.textContent = texto;
    el.title = titulo;
    return new maplibregl.Marker({ element: el });
  }
  const casa = marca('🏠', 'Entrega');
  const moto = marca('🛵', 'Repartidor');
  let encuadrado = false;
  // La app dibuja encima una hoja abajo y los botones arriba: se encuadra en lo que queda a la vista.
  const alto = document.getElementById('mapa').clientHeight;
  const margenes = { top: Math.round(alto * 0.16), bottom: Math.round(alto * 0.42), left: 50, right: 50 };

  function dibujar(datos) {
    if (!datos || !datos.entrega) return;
    casa.setLngLat([datos.entrega.lng, datos.entrega.lat]).addTo(mapa);
    if (datos.repartidor) moto.setLngLat([datos.repartidor.lng, datos.repartidor.lat]).addTo(mapa);
    else moto.remove();
    // Encuadra solo la primera vez: después la persona puede mover el mapa sin que se le escape.
    if (!encuadrado) {
      encuadrado = true;
      if (datos.repartidor) {
        const b = new maplibregl.LngLatBounds();
        b.extend([datos.entrega.lng, datos.entrega.lat]);
        b.extend([datos.repartidor.lng, datos.repartidor.lat]);
        mapa.fitBounds(b, { padding: margenes, maxZoom: 16, duration: 0 });
      } else {
        mapa.jumpTo({ center: [datos.entrega.lng, datos.entrega.lat], zoom: 15, padding: margenes });
      }
    }
  }

  mapa.on('load', () => {
    window.actualizar = dibujar;
    dibujar(window.__pendiente);
    document.body.dataset.listo = 'si';
  });`,
  });
}
