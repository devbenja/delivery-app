// La cola de despacho (contracts/events/despacho.asyncapi.yaml v0.3.0): lo que publica pedidos.
// Desde la Fase 11 usa el consumidor compartido de @delivery/shared (cola, sala de espera y DLQ) en vez de
// su copia propia, porque ahora escucha tres eventos y no uno.
import { Provider } from '@nestjs/common';
import { ConsumidorEventos, contratoEventos } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { DespachoService } from './despacho.service';

const pedidos = contratoEventos('pedidos.asyncapi.yaml');

/** Las colas de versiones anteriores: ya no tienen consumidor, se borran al arrancar. */
const COLAS_VIEJAS = [
  'despacho.pedido-creado',
  'despacho.pedido-creado.reintento',
  'despacho.pedido-creado.dlq',
  'despacho.pedido-confirmado',
  'despacho.pedido-confirmado.reintento',
  'despacho.pedido-confirmado.dlq',
];

export const consumidorPedidos: Provider = {
  provide: ConsumidorEventos,
  inject: [APP_CONFIG, DespachoService],
  useFactory: (config: AppConfig, despacho: DespachoService) =>
    new ConsumidorEventos({
      nombre: 'despacho',
      rabbitmqUrl: config.rabbitmqUrl,
      cola: 'despacho.pedidos',
      colasViejas: COLAS_VIEJAS,
      prefetch: config.prefetch,
      reintentoMs: config.reintentoMs,
      maxIntentos: config.maxIntentos,
      reconexionMs: config.reconexionMs,
      eventos: {
        'pedido.confirmado.v1': {
          validar: (e) => pedidos.validar('PedidoConfirmadoEvento', e),
          manejar: (e) => despacho.registrarPedido(e.payload),
        },
        'pedido.listo.v1': { validar: (e) => pedidos.validar('PedidoListoEvento', e), manejar: (e) => despacho.marcarListo(e.payload.pedido_id) },
        'pedido.cancelado.v1': {
          validar: (e) => pedidos.validar('PedidoCanceladoEvento', e),
          manejar: (e) => despacho.cancelarPedido(e.payload.pedido_id),
        },
        // Fase 20: el promedio del repartidor (contracts/events/despacho.asyncapi.yaml v0.7.0).
        'pedido.calificado.v1': {
          validar: (e) => pedidos.validar('PedidoCalificadoEvento', e),
          manejar: (e) => despacho.sumarCalificacion(e.payload),
        },
      },
    }),
};
