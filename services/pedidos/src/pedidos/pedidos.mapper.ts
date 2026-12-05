import type { Pedido, PedidoItem } from '../generated/prisma/client';
import { DireccionDto, PEDIDO_CREADO_V1, PedidoDto } from './pedidos.types';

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
    total_centavos: p.totalCentavos,
    moneda: p.moneda,
    direccion_entrega: direccion(p),
    notas: p.notas,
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
    payload: {
      pedido_id: pedido.id,
      cliente_id: pedido.cliente_id,
      comercio_id: pedido.comercio_id,
      items: pedido.items,
      total_centavos: pedido.total_centavos,
      moneda: pedido.moneda,
      direccion_entrega: pedido.direccion_entrega,
      creado_en: pedido.creado_en,
    },
  };
}
