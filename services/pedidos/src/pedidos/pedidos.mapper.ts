import type { Calificacion, Pedido, PedidoItem } from '../generated/prisma/client';
import { CalificacionDto, DireccionDto, MotivoCancelacion, PEDIDO_CREADO_V1, PedidoDto } from './pedidos.types';

/** Lo que hay que traer de la base para armar un PedidoDto completo. */
export const CON_DETALLE = { items: true, calificacion: true } as const;
type PedidoConItems = Pedido & { items: PedidoItem[]; calificacion: Calificacion | null };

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
    descuento_centavos: p.descuentoCentavos,
    codigo_cupon: p.codigoCupon,
    moneda: p.moneda,
    direccion_entrega: direccion(p),
    notas: p.notas,
    motivo_cancelacion: p.motivoCancelacion as MotivoCancelacion | null,
    vence_pago_en: p.vencePagoEn.toISOString(),
    repartidor_id: p.repartidorId,
    entregado_en: p.entregadoEn?.toISOString() ?? null,
    calificacion: p.calificacion
      ? { comercio: p.calificacion.estrellasComercio, repartidor: p.calificacion.estrellasRepartidor, creada_en: p.calificacion.creadaEn.toISOString() }
      : null,
    creado_en: p.creadoEn.toISOString(),
    actualizado_en: p.actualizadoEn.toISOString(),
  };
}

/** Una calificación de la base → la respuesta de la API (v0.8.0). */
export function aCalificacionDto(c: Calificacion): CalificacionDto {
  return {
    pedido_id: c.pedidoId,
    comercio_id: c.comercioId,
    repartidor_id: c.repartidorId,
    comercio: { estrellas: c.estrellasComercio, comentario: c.comentarioComercio },
    repartidor: { estrellas: c.estrellasRepartidor, comentario: c.comentarioRepartidor },
    creada_en: c.creadaEn.toISOString(),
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
    descuento_centavos: pedido.descuento_centavos,
    codigo_cupon: pedido.codigo_cupon,
    moneda: pedido.moneda,
    direccion_entrega: pedido.direccion_entrega,
    creado_en: pedido.creado_en,
  };
}
