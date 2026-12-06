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
