import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ValidacionFallida } from '../common/problem-details';
import { PrismaService } from '../prisma/prisma.service';
import { aPedidoDto, sobrePedidoCreado } from './pedidos.mapper';
import { CrearPedidoDto, PEDIDO_CREADO_V1, PedidoDto } from './pedidos.types';

const MAX_INT_POSTGRES = 2_147_483_647;

@Injectable()
export class PedidosService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Guarda el pedido y su evento en la outbox dentro de UNA transacción:
   * o se guardan los dos, o no se guarda ninguno. Publicar en RabbitMQ es trabajo del OutboxWorker.
   */
  async crear(dto: CrearPedidoDto, traceId: string): Promise<PedidoDto> {
    const totalCentavos = dto.items.reduce((suma, i) => suma + i.cantidad * i.precio_unitario_centavos, 0);
    if (totalCentavos > MAX_INT_POSTGRES) {
      throw new ValidacionFallida([{ campo: 'items', mensaje: 'el total del pedido supera el máximo permitido' }]);
    }

    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.create({
        data: {
          id: randomUUID(),
          clienteId: dto.cliente_id,
          comercioId: dto.comercio_id,
          totalCentavos,
          moneda: dto.moneda,
          direccionCalle: dto.direccion_entrega.calle,
          direccionReferencia: dto.direccion_entrega.referencia ?? null,
          direccionLat: dto.direccion_entrega.lat,
          direccionLng: dto.direccion_entrega.lng,
          notas: dto.notas ?? null,
          items: {
            create: dto.items.map((i, posicion) => ({
              posicion,
              productoId: i.producto_id,
              nombre: i.nombre,
              cantidad: i.cantidad,
              precioUnitarioCentavos: i.precio_unitario_centavos,
            })),
          },
        },
        include: { items: true },
      });
      const respuesta = aPedidoDto(pedido);

      const eventId = randomUUID();
      await tx.outboxEvent.create({
        data: {
          id: eventId,
          aggregateType: 'pedido',
          aggregateId: pedido.id,
          eventType: PEDIDO_CREADO_V1,
          occurredAt: pedido.creadoEn,
          payload: sobrePedidoCreado(eventId, traceId, respuesta),
        },
      });

      return respuesta;
    });
  }

  async obtener(id: string): Promise<PedidoDto | null> {
    const pedido = await this.prisma.pedido.findUnique({ where: { id }, include: { items: true } });
    return pedido ? aPedidoDto(pedido) : null;
  }
}
