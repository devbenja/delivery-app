// "Cómo llegar": abre la app de mapas del celular con la ruta hasta la parada (enlace universal de Google Maps).
import type { Punto } from './api';

export const enlaceDeRuta = ({ lat, lng }: Punto) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
