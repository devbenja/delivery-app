// La libreta de direcciones del cliente (docs/adr/020-direcciones-del-cliente.md). Sin pantalla.
import type { Direccion, DireccionGuardada, DireccionNueva } from './api';
import type { Punto } from './seguimiento-socket';

/** Donde abre el mapa si todavía no hay un punto: el centro de Managua. */
export const CENTRO_DE_MANAGUA: Punto = { lat: 12.1364, lng: -86.2514 };

/** Nombres que se eligen con un toque; cualquier otro se escribe. */
export const NOMBRES_SUGERIDOS = ['Casa', 'Trabajo'] as const;

/** Una dirección mientras se arma. `id` null = nueva; `punto` null = todavía no lo eligió en el mapa. */
export interface Borrador {
  id: string | null;
  nombre: string;
  calle: string;
  referencia: string;
  punto: Punto | null;
}

export const borradorNuevo = (existentes: { nombre: string }[]): Borrador => ({
  id: null,
  nombre: NOMBRES_SUGERIDOS.find((n) => !existentes.some((d) => d.nombre === n)) ?? '',
  calle: '',
  referencia: '',
  punto: null,
});

export const aBorrador = (d: DireccionGuardada): Borrador => ({ id: d.id, nombre: d.nombre, calle: d.calle, referencia: d.referencia ?? '', punto: { lat: d.lat, lng: d.lng } });

/** 6 decimales son 11 cm. Pedidos exige que el destino cotizado y el del pedido sean idénticos. */
export const redondear = ({ lat, lng }: Punto): Punto => ({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });

/** Managua y alrededores, a ojo: solo para avisar. El servidor no tiene todavía una zona de cobertura. */
export const enManagua = ({ lat, lng }: Punto): boolean => lat > 12.02 && lat < 12.22 && lng > -86.4 && lng < -86.08;

export function errorDelBorrador(b: Borrador): string | null {
  if (!b.punto) return 'Elige el punto en el mapa.';
  if (!b.nombre.trim()) return 'Ponle un nombre, por ejemplo Casa.';
  if (!b.calle.trim()) return 'Escribe el barrio o la calle.';
  return null;
}

/** El cuerpo de POST y PUT /usuarios/me/direcciones. Solo con un borrador sin errores. */
export function aGuardar(b: Borrador): DireccionNueva {
  if (!b.punto) throw new Error('Falta el punto');
  const referencia = b.referencia.trim();
  return { nombre: b.nombre.trim(), calle: b.calle.trim(), ...(referencia ? { referencia } : {}), ...redondear(b.punto) };
}

/** La copia que viaja en el pedido, como el sobre de una carta. */
export const aDireccionDeEntrega = (d: DireccionGuardada): Direccion => ({ calle: d.calle, ...(d.referencia ? { referencia: d.referencia } : {}), lat: d.lat, lng: d.lng });
