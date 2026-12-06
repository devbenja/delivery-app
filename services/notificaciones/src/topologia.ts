import type { Channel } from 'amqplib';
import type { AppConfig } from './config';

// Nombres y forma de las colas: contracts/events/notificaciones.asyncapi.yaml
export const EXCHANGE_EVENTOS = 'delivery.events';
export const ROUTING_KEY_PEDIDO_CONFIRMADO = 'pedido.confirmado.v1';
export const COLA = 'notificaciones.pedido-confirmado';
export const COLA_REINTENTO = 'notificaciones.pedido-confirmado.reintento';
export const COLA_DLQ = 'notificaciones.pedido-confirmado.dlq';
/** Hasta la v0.1.0 se escuchaba pedido.creado.v1: esas colas ya no tienen consumidor y se borran al arrancar. */
export const COLAS_VIEJAS = ['notificaciones.pedido-creado', 'notificaciones.pedido-creado.reintento', 'notificaciones.pedido-creado.dlq'];

/**
 * Declara (o confirma que ya existen) el exchange, las tres colas y el enlace.
 * Es idempotente: se llama en cada arranque y en cada reconexión.
 *
 *   delivery.events ──pedido.confirmado.v1──► COLA ──nack──► COLA_DLQ        (oficina de cartas sin destino)
 *                                          ▲
 *                     vence el TTL ────────┘
 *                     COLA_REINTENTO  ◄── el consumidor deja aquí una copia ante una falla transitoria
 */
export async function declararTopologia(canal: Channel, config: AppConfig): Promise<void> {
  await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
  // Desde la saga (docs/adr/004-saga-del-pedido.md) solo interesan los pedidos pagados.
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
  await canal.bindQueue(COLA, EXCHANGE_EVENTOS, ROUTING_KEY_PEDIDO_CONFIRMADO);
}
