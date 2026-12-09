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
  /** (v0.6.0) La cotización de envío firmada por despacho. */
  cotizacion_envio: string;
  /** (v0.9.0) El cupón a canjear. */
  codigo_cupon?: string;
};

export type PedidoDto = {
  id: string;
  cliente_id: string;
  comercio_id: string;
  estado: string;
  items: ItemPedidoDto[];
  subtotal_centavos: number;
  costo_envio_centavos: number;
  total_centavos: number;
  /** (v0.9.0) Lo que descontó el cupón (solo de los productos) y cuál fue. */
  descuento_centavos: number;
  codigo_cupon: string | null;
  moneda: string;
  direccion_entrega: DireccionDto;
  notas: string | null;
  motivo_cancelacion: MotivoCancelacion | null;
  vence_pago_en: string;
  /** (v0.8.0) Quién lo entregó y cuándo; null hasta ENTREGADO. */
  repartidor_id: string | null;
  entregado_en: string | null;
  /** (v0.8.0) Las estrellas que dio el cliente; null si todavía no calificó. */
  calificacion: { comercio: number; repartidor: number; creada_en: string } | null;
  creado_en: string;
  actualizado_en: string;
};

/** Lo que manda el cliente al calificar (v0.8.0). */
export interface CalificarPedidoDto {
  comercio: { estrellas: number; comentario?: string };
  repartidor: { estrellas: number; comentario?: string };
}

/** Una calificación guardada (v0.8.0). */
export interface CalificacionDto {
  pedido_id: string;
  comercio_id: string;
  repartidor_id: string;
  comercio: { estrellas: number; comentario: string | null };
  repartidor: { estrellas: number; comentario: string | null };
  creada_en: string;
}

/** Una página del historial (contracts/api/pedidos.openapi.yaml v0.5.0). */
export interface PaginaPedidosDto {
  pedidos: PedidoDto[];
  siguiente_cursor: string | null;
}

/** El resumen del día del comercio (contracts/api/pedidos.openapi.yaml v0.5.0). */
export interface ResumenDelDiaDto {
  fecha: string;
  zona_horaria: 'America/Managua';
  moneda: string;
  entregados: number;
  total_vendido_centavos: number;
  en_curso: number;
  rechazados: number;
}

/** Métricas del día de toda la plataforma (v0.7.0, panel de administración). */
export interface MetricasDelDiaDto {
  fecha: string;
  zona_horaria: 'America/Managua';
  moneda: string;
  creados: number;
  esperando_pago: number;
  en_curso: number;
  entregados: number;
  cancelados: number;
  cancelados_por_motivo: Partial<Record<MotivoCancelacion, number>>;
  facturado_centavos: number;
  envio_centavos: number;
  ticket_promedio_centavos: number;
}

export type MotivoCancelacion = 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO' | 'COMERCIO_CERRADO' | 'CANCELADO_POR_CLIENTE' | 'PAGO_VENCIDO' | 'RECHAZADO_POR_COMERCIO';

export const PEDIDO_CREADO_V1 = 'pedido.creado.v1';
export const PEDIDO_CONFIRMADO_V1 = 'pedido.confirmado.v1';
export const PEDIDO_CANCELADO_V1 = 'pedido.cancelado.v1';
export const PEDIDO_LISTO_V1 = 'pedido.listo.v1';
export const PEDIDO_CALIFICADO_V1 = 'pedido.calificado.v1';
