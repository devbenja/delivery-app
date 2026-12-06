import type { Punto } from './api';

const METROS_POR_GRADO_LAT = 111_320;

/**
 * Mueve un punto `metros` hacia `destino` (en línea recta). Si queda más cerca que eso, llega.
 * Sirve para probar sin GPS: una "moto simulada" que avanza un poco en cada vuelta.
 */
export function avanzar(desde: Punto, destino: Punto, metros: number): Punto {
  const metrosPorGradoLng = METROS_POR_GRADO_LAT * Math.cos((desde.lat * Math.PI) / 180);
  const dy = (destino.lat - desde.lat) * METROS_POR_GRADO_LAT;
  const dx = (destino.lng - desde.lng) * metrosPorGradoLng;
  const distancia = Math.hypot(dx, dy);
  // Solo lat y lng: el destino puede ser la entrega (que trae la calle) y el contrato no acepta campos extra.
  if (distancia <= metros) return { lat: destino.lat, lng: destino.lng };
  const f = metros / distancia;
  return { lat: desde.lat + (dy * f) / METROS_POR_GRADO_LAT, lng: desde.lng + (dx * f) / metrosPorGradoLng };
}
