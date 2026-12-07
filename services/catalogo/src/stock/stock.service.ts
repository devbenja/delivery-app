// Paso 2 de la saga del pedido (contracts/events/catalogo.asyncapi.yaml, docs/adr/004-saga-del-pedido.md):
// reservar el stock de un pedido nuevo y devolverlo (compensación) si el pedido se cancela.
import { Injectable, Logger } from '@nestjs/common';
import { filaOutbox, type Sobre, type TrabajadorOutbox } from '@delivery/shared';
import { MenuCache } from '../cache/menu-cache';
import { HorarioService } from '../horario/horario.service';
import { PrismaService } from '../prisma/prisma.service';

export interface PedidoCreado {
  pedido_id: string;
  comercio_id: string;
  moneda: string;
  items: { producto_id: string; cantidad: number; precio_unitario_centavos: number }[];
  creado_en: string;
}

export interface PedidoCancelado {
  pedido_id: string;
  comercio_id: string;
}

type Motivo = 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO' | 'COMERCIO_CERRADO';
type ItemReservado = { producto_id: string; cantidad: number };

interface FilaProducto {
  id: string;
  comercio_id: string;
  precio_centavos: number;
  moneda: string;
  stock: number;
}

@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);
  private trabajador?: TrabajadorOutbox;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: MenuCache,
    private readonly horarios: HorarioService,
  ) {}

  /** Lo conecta el módulo: para publicar enseguida en vez de esperar al próximo ciclo de la outbox. */
  usarTrabajador(trabajador: TrabajadorOutbox) {
    this.trabajador = trabajador;
  }

  /**
   * Reserva todo o nada, en UNA transacción:
   * 1. Inserta la reserva primero (clave primaria = pedido): si ya existía, es un evento repetido o hay una
   *    lápida, y no se hace nada. Si dos copias llegan juntas, la segunda espera a la primera y choca.
   * 2. Si el comercio estaba cerrado a la hora del PEDIDO (`creado_en`, no la de ahora: un reintento minutos
   *    después decide lo mismo), rechaza con COMERCIO_CERRADO sin tocar el stock.
   * 3. Bloquea las filas de los productos (FOR UPDATE, siempre en el mismo orden para no trabarse con otra
   *    reserva) y verifica dueño, precio, moneda y stock.
   * 4. Resta el stock y guarda la respuesta en la outbox; o marca la reserva RECHAZADA con el motivo.
   */
  async reservar(evento: Sobre<PedidoCreado>): Promise<void> {
    const p = evento.payload;
    const cantidades = new Map<string, number>();
    for (const i of p.items) cantidades.set(i.producto_id, (cantidades.get(i.producto_id) ?? 0) + i.cantidad);
    const items: ItemReservado[] = [...cantidades].map(([producto_id, cantidad]) => ({ producto_id, cantidad }));

    const resultado = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.reserva.createMany({
        data: [{ pedidoId: p.pedido_id, comercioId: p.comercio_id, estado: 'RESERVADA', items }],
        skipDuplicates: true,
      });
      if (count === 0) return 'repetido' as const;

      const abierto = await this.horarios.abiertoEn(p.comercio_id, new Date(p.creado_en), tx);
      const ids = abierto ? [...cantidades.keys()].sort() : [];
      const filas = await tx.$queryRaw<FilaProducto[]>`
        SELECT id, comercio_id, precio_centavos, moneda, stock
        FROM productos
        WHERE id = ANY(${ids}::uuid[])
        ORDER BY id
        FOR UPDATE`;
      const productos = new Map(filas.map((f) => [f.id, f]));
      const rechazo: { motivo: Motivo; producto_id: string | null } | null = abierto
        ? this.verificar(p, productos, cantidades)
        : { motivo: 'COMERCIO_CERRADO', producto_id: null };

      if (rechazo) {
        await tx.reserva.update({ where: { pedidoId: p.pedido_id }, data: { estado: 'RECHAZADA', motivo: rechazo.motivo } });
      } else {
        for (const { producto_id, cantidad } of items) {
          await tx.producto.update({ where: { id: producto_id }, data: { stock: { decrement: cantidad } } });
        }
      }

      await tx.outboxEvent.create({
        data: filaOutbox({
          eventType: rechazo ? 'stock.rechazado.v1' : 'stock.reservado.v1',
          aggregateType: 'reserva',
          aggregateId: p.pedido_id,
          traceId: evento.trace_id,
          payload: rechazo
            ? { pedido_id: p.pedido_id, comercio_id: p.comercio_id, motivo: rechazo.motivo, producto_id: rechazo.producto_id }
            : { pedido_id: p.pedido_id, comercio_id: p.comercio_id },
        }),
      });
      return rechazo ? ('rechazada' as const) : ('reservada' as const);
    });

    if (resultado === 'repetido') {
      this.logger.log(`Pedido ${p.pedido_id}: ya tenía reserva (evento repetido o pedido ya cancelado)`);
      return;
    }
    this.logger.log(`Pedido ${p.pedido_id}: reserva de stock ${resultado}`);
    // Primero se guarda en Postgres y recién después se borra la copia del menú (igual que en la Fase 5).
    if (resultado === 'reservada') await this.cache.invalidar(p.comercio_id);
    this.trabajador?.avisar();
  }

  /**
   * La compensación: devuelve el stock de una reserva RESERVADA y la marca LIBERADA (una sola vez:
   * el cambio de estado es condicional). Si todavía no había reserva, deja una lápida CANCELADA.
   */
  async liberar(evento: Sobre<PedidoCancelado>): Promise<void> {
    const p = evento.payload;
    const resultado = await this.prisma.$transaction(async (tx) => {
      const lapida = await tx.reserva.createMany({
        data: [{ pedidoId: p.pedido_id, comercioId: p.comercio_id, estado: 'CANCELADA', items: [] }],
        skipDuplicates: true,
      });
      if (lapida.count === 1) return 'lapida' as const;

      const liberada = await tx.reserva.updateMany({ where: { pedidoId: p.pedido_id, estado: 'RESERVADA' }, data: { estado: 'LIBERADA' } });
      if (liberada.count === 0) return 'nada' as const;

      const reserva = await tx.reserva.findUniqueOrThrow({ where: { pedidoId: p.pedido_id } });
      for (const { producto_id, cantidad } of reserva.items as ItemReservado[]) {
        // updateMany: si el comercio borró el producto mientras tanto, no hay nada a qué devolverle stock.
        await tx.producto.updateMany({ where: { id: producto_id }, data: { stock: { increment: cantidad } } });
      }
      return 'liberada' as const;
    });

    if (resultado === 'liberada') {
      this.logger.log(`Pedido ${p.pedido_id} cancelado: stock devuelto al menú`);
      await this.cache.invalidar(p.comercio_id);
    } else if (resultado === 'lapida') {
      this.logger.log(`Pedido ${p.pedido_id} cancelado antes de reservar: queda una lápida`);
    }
  }

  private verificar(p: PedidoCreado, productos: Map<string, FilaProducto>, cantidades: Map<string, number>): { motivo: Motivo; producto_id: string } | null {
    // En el orden del pedido, para informar el primer ítem que falla.
    for (const item of p.items) {
      const prod = productos.get(item.producto_id);
      if (!prod || prod.comercio_id !== p.comercio_id) return { motivo: 'PRODUCTO_NO_ENCONTRADO', producto_id: item.producto_id };
      if (prod.precio_centavos !== item.precio_unitario_centavos || prod.moneda !== p.moneda) {
        return { motivo: 'PRECIO_DISTINTO', producto_id: item.producto_id };
      }
    }
    for (const item of p.items) {
      if (productos.get(item.producto_id)!.stock < cantidades.get(item.producto_id)!) return { motivo: 'SIN_STOCK', producto_id: item.producto_id };
    }
    return null;
  }
}
