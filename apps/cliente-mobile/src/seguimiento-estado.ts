// Cómo cambia la "foto" del pedido cuando llega una posición en vivo por el WebSocket.
import type { EstadoPedido } from './pedido-flujo';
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

export type ClaveMomento = 'esperando_comercio' | 'cocinando' | 'listo' | 'en_camino' | 'entregado' | 'cancelado';

export interface Momento {
  clave: ClaveMomento;
  titulo: string;
  detalle: string;
  /** Si tiene sentido mostrar la ETA (hay una moto andando). */
  conEta: boolean;
}

const ORDEN: ClaveMomento[] = ['esperando_comercio', 'cocinando', 'listo', 'en_camino', 'entregado'];

const DE_PEDIDO: Partial<Record<EstadoPedido, ClaveMomento>> = {
  CONFIRMADO: 'esperando_comercio',
  EN_PREPARACION: 'cocinando',
  LISTO_PARA_RETIRO: 'listo',
  EN_CAMINO: 'en_camino',
  ENTREGADO: 'entregado',
};

const DE_DESPACHO: Record<Exclude<SeguimientoInicial['estado'], 'CANCELADO'>, ClaveMomento> = {
  BUSCANDO_REPARTIDOR: 'esperando_comercio',
  // Con repartidor pero sin saber del pedido, lo más probable es que ya esté en la cocina.
  ASIGNADO: 'cocinando',
  EN_CAMINO: 'en_camino',
  ENTREGADO: 'entregado',
};

/**
 * Junta lo que sabe pedidos (la cocina) con lo que sabe despacho (la moto). Cada servicio se entera por
 * eventos y uno puede ir un paso adelante del otro: se muestra el más avanzado, porque la máquina de
 * estados nunca retrocede. Cancelado gana siempre.
 */
export function momentoDelPedido(despacho: SeguimientoInicial['estado'], pedido: EstadoPedido | null): Momento {
  const conRepartidor = despacho === 'ASIGNADO' || despacho === 'EN_CAMINO';
  if (despacho === 'CANCELADO' || pedido === 'CANCELADO') {
    return { clave: 'cancelado', titulo: 'Pedido cancelado', detalle: 'El pedido se canceló.', conEta: false };
  }
  const segunPedido = pedido ? DE_PEDIDO[pedido] : undefined;
  const segunDespacho = DE_DESPACHO[despacho];
  const clave = segunPedido && ORDEN.indexOf(segunPedido) > ORDEN.indexOf(segunDespacho) ? segunPedido : segunDespacho;
  const moto = conRepartidor ? 'Tu repartidor ya va hacia el comercio.' : 'Estamos buscando quién te lo lleve.';
  switch (clave) {
    case 'esperando_comercio':
      return { clave, titulo: 'Esperando al comercio', detalle: 'Ya pagaste. El comercio está revisando tu pedido.', conEta: false };
    case 'cocinando':
      return { clave, titulo: 'Preparando tu pedido', detalle: `La cocina ya lo aceptó. ${moto}`, conEta: conRepartidor };
    case 'listo':
      return { clave, titulo: 'Listo para retirar', detalle: conRepartidor ? 'Tu repartidor está por pasar a buscarlo.' : 'Estamos buscando quién te lo lleve.', conEta: conRepartidor };
    case 'en_camino':
      return { clave, titulo: 'Tu pedido va en camino', detalle: 'Síguelo en el mapa en tiempo real.', conEta: true };
    default:
      return { clave: 'entregado', titulo: '¡Entregado!', detalle: 'Buen provecho. Gracias por pedir con Antojo.', conEta: false };
  }
}
