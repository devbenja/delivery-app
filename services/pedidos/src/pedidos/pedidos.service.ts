import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { filaOutbox, type Sobre, ValidacionFallida, traceparentActual } from '@delivery/shared';
import type { EstadoPedido, Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { aPedidoDto, datosDelPedido, sobrePedidoCreado } from './pedidos.mapper';
import {
  CrearPedidoDto,
  MotivoCancelacion,
  PEDIDO_CANCELADO_V1,
  PEDIDO_CONFIRMADO_V1,
  PEDIDO_CREADO_V1,
  PedidoDto,
} from './pedidos.types';

const MAX_INT_POSTGRES = 2_147_483_647;
/** Se puede cancelar mientras todavía no hay un pago aprobado. */
const CANCELABLE: EstadoPedido[] = ['CREADO', 'PENDIENTE_PAGO'];

type Tx = Prisma.TransactionClient;

export type ResultadoCancelar = { tipo: 'cancelado'; pedido: PedidoDto } | { tipo: 'no-existe' } | { tipo: 'no-cancelable'; estado: string };

/** Lo que llega de catálogo y de pagos (contracts/events/catalogo.asyncapi.yaml y pagos.asyncapi.yaml). */
export interface StockReservado {
  pedido_id: string;
}
export interface StockRechazado {
  pedido_id: string;
  motivo: 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO';
}
export interface PagoAprobado {
  pedido_id: string;
  pago_id: string;
}

/**
 * Pedidos es quien lleva la saga: el estado del pedido ES el estado de la saga (docs/adr/004-saga-del-pedido.md).
 *
 * Cada paso es un `updateMany` condicionado al estado esperado ("pásalo a X solo si sigue en Y"), dentro de una
 * transacción que también guarda el evento en la outbox. Así:
 *   - un evento repetido o atrasado no encuentra el estado esperado y no cambia nada (idempotente);
 *   - dos cosas al mismo tiempo (cancelar mientras llega el pago) no pueden ganar las dos: la base decide.
 */
@Injectable()
export class PedidosService {
  private readonly logger = new Logger(PedidosService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Guarda el pedido y su evento en la outbox dentro de UNA transacción:
   * o se guardan los dos, o no se guarda ninguno. Publicar en RabbitMQ es trabajo del OutboxWorker.
   */
  async crear(dto: CrearPedidoDto, traceId: string): Promise<PedidoDto> {
    const totalCentavos = dto.items.reduce((suma, i) => suma + i.cantidad * i.precio_unitario_centavos, 0);
    if (totalCentavos > MAX_INT_POSTGRES) {
      throw new ValidacionFallida([{ campo: 'items', mensaje: 'el total del pedido supera el máximo permitido' }]);
    }

    const ahora = new Date();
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
          creadoEn: ahora,
          vencePagoEn: new Date(ahora.getTime() + this.config.plazoPagoMs),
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
          // De qué span cuelga la publicación (docs/adr/005-observabilidad.md).
          traceparent: traceparentActual() ?? null,
        },
      });

      // Con el id en el log, `pnpm traza <pedido_id>` encuentra el recorrido desde el primer paso.
      this.logger.log(`Pedido ${pedido.id} creado: esperando la reserva de stock`);
      return respuesta;
    });
  }

  async obtener(id: string): Promise<PedidoDto | null> {
    const pedido = await this.prisma.pedido.findUnique({ where: { id }, include: { items: true } });
    return pedido ? aPedidoDto(pedido) : null;
  }

  // ───────────────────────── La saga ─────────────────────────

  /** Catálogo reservó el stock: CREADO → PENDIENTE_PAGO (ya se puede pagar). */
  async stockReservado(evento: Sobre<StockReservado>): Promise<void> {
    const { count } = await this.prisma.pedido.updateMany({
      where: { id: evento.payload.pedido_id, estado: 'CREADO' },
      data: { estado: 'PENDIENTE_PAGO' },
    });
    this.registrar(count, evento.payload.pedido_id, 'stock reservado → PENDIENTE_PAGO');
  }

  /** Catálogo no pudo reservar: CREADO → CANCELADO con su motivo (no hay nada que compensar). */
  async stockRechazado(evento: Sobre<StockRechazado>): Promise<void> {
    const cancelado = await this.prisma.$transaction((tx) =>
      this.cancelar(tx, evento.payload.pedido_id, ['CREADO'], evento.payload.motivo, evento.trace_id),
    );
    this.registrar(cancelado ? 1 : 0, evento.payload.pedido_id, `stock rechazado (${evento.payload.motivo}) → CANCELADO`);
  }

  /**
   * Pagos aprobó el cobro: PENDIENTE_PAGO → CONFIRMADO y `pedido.confirmado.v1` (la cocina y la moto).
   * Si el pedido ya estaba CANCELADO no se revive: pagos ve `pedido.cancelado.v1` y reembolsa por su cuenta.
   */
  async pagoAprobado(evento: Sobre<PagoAprobado>): Promise<void> {
    const pedidoId = evento.payload.pedido_id;
    const confirmado = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.pedido.updateMany({ where: { id: pedidoId, estado: 'PENDIENTE_PAGO' }, data: { estado: 'CONFIRMADO' } });
      if (count === 0) return false;
      const pedido = aPedidoDto(await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: { items: true } }));
      await tx.outboxEvent.create({
        data: filaOutbox({
          eventType: PEDIDO_CONFIRMADO_V1,
          aggregateType: 'pedido',
          aggregateId: pedidoId,
          traceId: evento.trace_id,
          payload: { ...datosDelPedido(pedido), confirmado_en: pedido.actualizado_en },
        }),
      });
      return true;
    });
    this.registrar(confirmado ? 1 : 0, pedidoId, `pago ${evento.payload.pago_id} aprobado → CONFIRMADO`);
  }

  /** El cliente cancela su pedido antes de pagarlo. Repetirlo devuelve el mismo pedido cancelado. */
  async cancelarPorCliente(clienteId: string, pedidoId: string, traceId: string): Promise<ResultadoCancelar> {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.pedido.findUnique({ where: { id: pedidoId } });
      // Un pedido ajeno responde igual que uno inexistente.
      if (!actual || actual.clienteId !== clienteId) return { tipo: 'no-existe' as const };

      const cancelado = await this.cancelar(tx, pedidoId, CANCELABLE, 'CANCELADO_POR_CLIENTE', traceId);
      const pedido = aPedidoDto(await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: { items: true } }));
      if (cancelado || pedido.motivo_cancelacion === 'CANCELADO_POR_CLIENTE') return { tipo: 'cancelado' as const, pedido };
      return { tipo: 'no-cancelable' as const, estado: pedido.estado };
    });
  }

  /** Cancela los pedidos cuyo plazo de pago venció sin un pago aprobado (lo llama el BarridoVencimientos). */
  async cancelarVencidos(): Promise<number> {
    const vencidos = await this.prisma.pedido.findMany({
      where: { estado: { in: CANCELABLE }, vencePagoEn: { lt: new Date() } },
      select: { id: true },
      take: 100,
    });
    let cancelados = 0;
    for (const { id } of vencidos) {
      if (await this.prisma.$transaction((tx) => this.cancelar(tx, id, CANCELABLE, 'PAGO_VENCIDO'))) cancelados++;
    }
    if (cancelados > 0) this.logger.log(`${cancelados} pedido(s) cancelados por plazo de pago vencido`);
    return cancelados;
  }

  /** Pasa a CANCELADO si el pedido sigue en uno de `desde`, y guarda `pedido.cancelado.v1` en la outbox. */
  private async cancelar(tx: Tx, pedidoId: string, desde: EstadoPedido[], motivo: MotivoCancelacion, traceId?: string): Promise<boolean> {
    const { count } = await tx.pedido.updateMany({
      where: { id: pedidoId, estado: { in: desde } },
      data: { estado: 'CANCELADO', motivoCancelacion: motivo },
    });
    if (count === 0) return false;
    const pedido = await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId } });
    await tx.outboxEvent.create({
      data: filaOutbox({
        eventType: PEDIDO_CANCELADO_V1,
        aggregateType: 'pedido',
        aggregateId: pedidoId,
        traceId,
        ocurrioEn: pedido.actualizadoEn,
        payload: {
          pedido_id: pedidoId,
          cliente_id: pedido.clienteId,
          comercio_id: pedido.comercioId,
          motivo,
          cancelado_en: pedido.actualizadoEn.toISOString(),
        },
      }),
    });
    return true;
  }

  private registrar(cambios: number, pedidoId: string, que: string) {
    if (cambios > 0) this.logger.log(`Pedido ${pedidoId}: ${que}`);
    else this.logger.log(`Pedido ${pedidoId}: ${que} ignorado (no estaba en el estado esperado: evento repetido o atrasado)`);
  }
}
