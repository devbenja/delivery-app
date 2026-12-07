import type { Pedido, PedidoItem } from '../generated/prisma/client';
import { DireccionDto, MotivoCancelacion, PEDIDO_CREADO_V1, PedidoDto } from './pedidos.types';

type PedidoConItems = Pedido & { items: PedidoItem[] };

function direccion(p: Pedido): DireccionDto {
  return {
    calle: p.direccionCalle,
    ...(p.direccionReferencia !== null && { referencia: p.direccionReferencia }),
    lat: p.direccionLat,
    lng: p.direccionLng,
  };
}

/** Fila de la base (camelCase) → respuesta de la API (snake_case, según el contrato). */
export function aPedidoDto(p: PedidoConItems): PedidoDto {
  return {
    id: p.id,
    cliente_id: p.clienteId,
    comercio_id: p.comercioId,
    estado: p.estado,
    items: [...p.items]
      .sort((a, b) => a.posicion - b.posicion)
      .map((i) => ({
        producto_id: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precio_unitario_centavos: i.precioUnitarioCentavos,
      })),
    subtotal_centavos: p.subtotalCentavos,
    costo_envio_centavos: p.costoEnvioCentavos,
    total_centavos: p.totalCentavos,
    moneda: p.moneda,
    direccion_entrega: direccion(p),
    notas: p.notas,
    motivo_cancelacion: p.motivoCancelacion as MotivoCancelacion | null,
    vence_pago_en: p.vencePagoEn.toISOString(),
    creado_en: p.creadoEn.toISOString(),
    actualizado_en: p.actualizadoEn.toISOString(),
  };
}

/** Sobre del evento `pedido.creado.v1`, según contracts/events/pedidos.asyncapi.yaml. */
export function sobrePedidoCreado(eventId: string, traceId: string, pedido: PedidoDto) {
  return {
    event_id: eventId,
    trace_id: traceId,
    timestamp: pedido.creado_en,
    event_type: PEDIDO_CREADO_V1,
    payload: datosDelPedido(pedido),
  };
}

/** Los datos del pedido que viajan en `pedido.creado.v1` y `pedido.confirmado.v1` (esquema DatosPedido). */
export function datosDelPedido(pedido: PedidoDto) {
  return {
    pedido_id: pedido.id,
    cliente_id: pedido.cliente_id,
    comercio_id: pedido.comercio_id,
    items: pedido.items,
    subtotal_centavos: pedido.subtotal_centavos,
    costo_envio_centavos: pedido.costo_envio_centavos,
    total_centavos: pedido.total_centavos,
    moneda: pedido.moneda,
    direccion_entrega: pedido.direccion_entrega,
    creado_en: pedido.creado_en,
  };
}
