// Forma de `pedido.confirmado.v1` según contracts/events/pedidos.asyncapi.yaml (esquema PedidoConfirmadoEvento).
// El consumidor valida cada mensaje contra el YAML antes de tratarlo como este tipo.

export interface ItemPedido {
  producto_id: string;
  nombre: string;
  cantidad: number;
  precio_unitario_centavos: number;
}

export interface PedidoConfirmadoEvento {
  event_id: string;
  trace_id: string;
  timestamp: string;
  event_type: 'pedido.confirmado.v1';
  payload: {
    pedido_id: string;
    cliente_id: string;
    comercio_id: string;
    items: ItemPedido[];
    total_centavos: number;
    moneda: string;
    direccion_entrega: { calle: string; referencia?: string; lat: number; lng: number };
    creado_en: string;
    confirmado_en: string;
  };
}

// ── Fase 19: los otros cinco eventos del pedido (pedidos.asyncapi.yaml y despacho.asyncapi.yaml) ──

interface Sobre<T extends string, P> {
  event_id: string;
  trace_id: string;
  timestamp: string;
  event_type: T;
  payload: P;
}

export type MotivoCancelacion =
  | 'SIN_STOCK'
  | 'PRODUCTO_NO_ENCONTRADO'
  | 'PRECIO_DISTINTO'
  | 'COMERCIO_CERRADO'
  | 'CANCELADO_POR_CLIENTE'
  | 'PAGO_VENCIDO'
  | 'RECHAZADO_POR_COMERCIO';

export type PedidoCanceladoEvento = Sobre<'pedido.cancelado.v1', { pedido_id: string; cliente_id: string; comercio_id: string; motivo: MotivoCancelacion; cancelado_en: string }>;
export type PedidoListoEvento = Sobre<'pedido.listo.v1', { pedido_id: string; cliente_id: string; comercio_id: string; listo_en: string }>;
export type PedidoAsignadoEvento = Sobre<'pedido.asignado.v1', { pedido_id: string; repartidor_id: string; asignado_en: string }>;
export type PedidoRetiradoEvento = Sobre<'pedido.retirado.v1', { pedido_id: string; repartidor_id: string; retirado_en: string }>;
export type PedidoEntregadoEvento = Sobre<'pedido.entregado.v1', { pedido_id: string; repartidor_id: string; entregado_en: string }>;

export type EventoDelPedido = PedidoConfirmadoEvento | PedidoCanceladoEvento | PedidoListoEvento | PedidoAsignadoEvento | PedidoRetiradoEvento | PedidoEntregadoEvento;

/** Cada `event_type` que escucha el servicio: qué contrato y qué esquema lo validan. */
export const ESQUEMAS: Record<EventoDelPedido['event_type'], { contrato: 'pedidos.asyncapi.yaml' | 'despacho.asyncapi.yaml'; esquema: string }> = {
  'pedido.confirmado.v1': { contrato: 'pedidos.asyncapi.yaml', esquema: 'PedidoConfirmadoEvento' },
  'pedido.cancelado.v1': { contrato: 'pedidos.asyncapi.yaml', esquema: 'PedidoCanceladoEvento' },
  'pedido.listo.v1': { contrato: 'pedidos.asyncapi.yaml', esquema: 'PedidoListoEvento' },
  'pedido.asignado.v1': { contrato: 'despacho.asyncapi.yaml', esquema: 'PedidoAsignadoEvento' },
  'pedido.retirado.v1': { contrato: 'despacho.asyncapi.yaml', esquema: 'PedidoRetiradoEvento' },
  'pedido.entregado.v1': { contrato: 'despacho.asyncapi.yaml', esquema: 'PedidoEntregadoEvento' },
};
