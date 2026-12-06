// Cómo cambia la "foto" del pedido cuando llega una posición en vivo por el WebSocket.
import type { PosicionEnVivo, SeguimientoInicial } from './seguimiento-socket';

/**
 * Aplica una posición a la foto. Despacho solo publica posiciones del repartidor ASIGNADO
 * (contracts/events/despacho.asyncapi.yaml): si llega una mientras la foto dice "buscando",
 * el pedido ya tiene repartidor, y se muestra al instante sin esperar al próximo pedido de la foto.
 */
export function conPosicion(foto: SeguimientoInicial | null, p: PosicionEnVivo): SeguimientoInicial | null {
  if (!foto) return null;
  const repartidor = { repartidor_id: p.repartidor_id, lat: p.lat, lng: p.lng, actualizado_en: p.actualizado_en };
  const estado = foto.estado === 'BUSCANDO_REPARTIDOR' ? 'ASIGNADO' : foto.estado;
  return { ...foto, estado, repartidor };
}
