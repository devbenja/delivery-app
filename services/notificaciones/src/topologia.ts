import type { Channel } from 'amqplib';
import type { AppConfig } from './config';

// Nombres y forma de las colas: contracts/events/notificaciones.asyncapi.yaml
export const EXCHANGE_EVENTOS = 'delivery.events';
/** Los seis eventos del pedido que avisan a alguien (v0.5.0, Fase 19). */
export const ROUTING_KEYS = ['pedido.confirmado.v1', 'pedido.cancelado.v1', 'pedido.listo.v1', 'pedido.asignado.v1', 'pedido.retirado.v1', 'pedido.entregado.v1'];
export const COLA = 'notificaciones.pedidos';
export const COLA_REINTENTO = 'notificaciones.pedidos.reintento';
export const COLA_DLQ = 'notificaciones.pedidos.dlq';
/**
 * Colas de versiones anteriores, sin consumidor: se borran al arrancar. Hasta v0.1.0 se escuchaba pedido.creado.v1;
 * hasta v0.4.0, solo pedido.confirmado.v1 en su propia cola.
 */
export const COLAS_VIEJAS = [
  'notificaciones.pedido-creado',
  'notificaciones.pedido-creado.reintento',
  'notificaciones.pedido-creado.dlq',
  'notificaciones.pedido-confirmado',
  'notificaciones.pedido-confirmado.reintento',
  'notificaciones.pedido-confirmado.dlq',
];

/**
 * Declara (o confirma que ya existen) el exchange, las tres colas y el enlace.
 * Es idempotente: se llama en cada arranque y en cada reconexión.
 *
 *   delivery.events ──6 routing keys──► COLA ──nack──► COLA_DLQ        (oficina de cartas sin destino)
 *                                          ▲
 *                     vence el TTL ────────┘
 *                     COLA_REINTENTO  ◄── el consumidor deja aquí una copia ante una falla transitoria
 */
export async function declararTopologia(canal: Channel, config: AppConfig): Promise<void> {
  await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
  for (const vieja of COLAS_VIEJAS) await canal.deleteQueue(vieja);
  await canal.assertQueue(COLA_DLQ, { durable: true });
  await canal.assertQueue(COLA_REINTENTO, {
    durable: true,
    arguments: {
      'x-message-ttl': config.reintentoMs,
      // Al vencer la espera, el mensaje vuelve a la cola principal por el exchange por defecto ("").
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': COLA,
    },
  });
  await canal.assertQueue(COLA, {
    durable: true,
    arguments: {
      // Todo mensaje rechazado sin requeue (nack) termina en la DLQ.
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': COLA_DLQ,
    },
  });
  for (const clave of ROUTING_KEYS) await canal.bindQueue(COLA, EXCHANGE_EVENTOS, clave);
}
