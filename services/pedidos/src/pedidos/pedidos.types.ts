// Tipos que reflejan los esquemas de contracts/api/pedidos.openapi.yaml (en snake_case, como el contrato).
// Son `type` (no `interface`) para que Prisma los acepte como valores JSON en la outbox.

export type ItemPedidoDto = {
  producto_id: string;
  nombre: string;
  cantidad: number;
  precio_unitario_centavos: number;
};

export type DireccionDto = {
  calle: string;
  referencia?: string;
  lat: number;
  lng: number;
};

export type CrearPedidoDto = {
  cliente_id: string;
  comercio_id: string;
  moneda: string;
  items: ItemPedidoDto[];
  direccion_entrega: DireccionDto;
  notas?: string;
};

export type PedidoDto = {
  id: string;
  cliente_id: string;
  comercio_id: string;
  estado: string;
  items: ItemPedidoDto[];
  total_centavos: number;
  moneda: string;
  direccion_entrega: DireccionDto;
  notas: string | null;
  motivo_cancelacion: MotivoCancelacion | null;
  vence_pago_en: string;
  creado_en: string;
  actualizado_en: string;
};

export type MotivoCancelacion = 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO' | 'CANCELADO_POR_CLIENTE' | 'PAGO_VENCIDO' | 'RECHAZADO_POR_COMERCIO';

export const PEDIDO_CREADO_V1 = 'pedido.creado.v1';
export const PEDIDO_CONFIRMADO_V1 = 'pedido.confirmado.v1';
export const PEDIDO_CANCELADO_V1 = 'pedido.cancelado.v1';
export const PEDIDO_LISTO_V1 = 'pedido.listo.v1';
