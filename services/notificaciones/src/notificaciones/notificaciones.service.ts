import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Pedido, Prisma, TipoDestinatario, TipoNotificacion } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EnviadorPush } from '../push/enviador';
import type {
  EventoDelPedido,
  MotivoCancelacion,
  PedidoAsignadoEvento,
  PedidoCanceladoEvento,
  PedidoConfirmadoEvento,
  PedidoEntregadoEvento,
  PedidoListoEvento,
  PedidoRetiradoEvento,
} from './eventos';

function formatearMonto(centavos: number, moneda: string): string {
  try {
    return new Intl.NumberFormat('es-NI', { style: 'currency', currency: moneda }).format(centavos / 100);
  } catch {
    // Código de moneda que Intl no conoce: mejor un formato simple que fallar el aviso.
    return `${moneda} ${(centavos / 100).toFixed(2)}`;
  }
}

const productos = (n: number) => `${n} ${n === 1 ? 'producto' : 'productos'}`;

/** Por qué se canceló, contado al cliente. Antes de pagar no se cobró nada; si el comercio lo rechaza, se devuelve. */
const MOTIVO_PARA_EL_CLIENTE: Record<Exclude<MotivoCancelacion, 'CANCELADO_POR_CLIENTE'>, string> = {
  SIN_STOCK: 'Un producto se agotó antes de confirmarlo. No se te cobró nada.',
  PRODUCTO_NO_ENCONTRADO: 'Un producto ya no está en el menú. No se te cobró nada.',
  PRECIO_DISTINTO: 'Un precio cambió antes de confirmarlo. No se te cobró nada.',
  COMERCIO_CERRADO: 'El comercio estaba cerrado. No se te cobró nada.',
  PAGO_VENCIDO: 'Pasó el tiempo para pagarlo. No se te cobró nada.',
  RECHAZADO_POR_COMERCIO: 'El comercio no pudo aceptarlo. Te devolvemos el dinero.',
};

interface Aviso {
  destinatarioTipo: TipoDestinatario;
  destinatarioId: string;
  tipo: TipoNotificacion;
  titulo: string;
  mensaje: string;
}

/** El evento llegó antes que `pedido.confirmado.v1`: es transitorio, el consumidor lo reintenta. */
export class PedidoDesconocido extends Error {
  constructor(pedidoId: string) {
    super(`Todavía no se conoce el pedido ${pedidoId} (falta su pedido.confirmado.v1)`);
  }
}

type Tx = Prisma.TransactionClient;

/**
 * Si el pedido todavía no se conoce, se vuelve a mirar unas veces antes de mandar el mensaje a la sala de espera
 * (5 s). Lo normal es que despacho asigne en milisegundos: pedido.asignado.v1 llega casi junto con
 * pedido.confirmado.v1, que todavía se está guardando. Esperar un poco acá evita demorar el aviso más urgente.
 */
const ESPERAS_PEDIDO_DESCONOCIDO_MS = [100, 200, 300];
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Decide a quién avisar de cada cambio del pedido (contracts/events/notificaciones.asyncapi.yaml v0.5.0, sección 1)
 * y deja los envíos push listos para el enviador (sección 4).
 *
 * Todo lo de un evento va en UNA transacción: la ficha del pedido, los avisos y sus envíos. Si algo falla, no
 * queda nada a medias y el consumidor reintenta el mensaje.
 */
@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly enviador: EnviadorPush,
  ) {}

  /** Mantiene el nombre de antes: los tests y el resto del código lo usan. */
  avisarPedidoConfirmado(evento: PedidoConfirmadoEvento): Promise<number> {
    return this.procesar(evento);
  }

  /** Guarda los avisos del evento. Devuelve cuántos avisos nuevos guardó (0 = repetido o sin destinatarios). */
  async procesar(evento: EventoDelPedido): Promise<number> {
    const { avisos, envios } = await this.guardarEvento(evento);

    if (avisos.length === 0) {
      this.logger.log(`Evento ${evento.event_id} (${evento.event_type}): nada nuevo que avisar`);
      return 0;
    }
    for (const a of avisos) {
      const n = envios.get(a.destinatarioId) ?? 0;
      this.logger.log(`📨 ${a.tipo} → ${a.destinatarioTipo} ${a.destinatarioId}: ${a.titulo} — ${a.mensaje} (${n} ${n === 1 ? 'celular' : 'celulares'})`);
    }
    if (envios.size > 0) this.enviador.despertar();
    return avisos.length;
  }

  private async guardarEvento(evento: EventoDelPedido) {
    for (let intento = 0; ; intento++) {
      try {
        return await this.prisma.$transaction(async (tx) => this.guardar(tx, evento, await this.avisosDe(tx, evento)));
      } catch (err) {
        if (!(err instanceof PedidoDesconocido) || intento >= ESPERAS_PEDIDO_DESCONOCIDO_MS.length) throw err;
        await dormir(ESPERAS_PEDIDO_DESCONOCIDO_MS[intento]);
      }
    }
  }

  /** La ficha del pedido, bloqueada hasta el final de la transacción: dos eventos del mismo pedido no se pisan. */
  private async ficha(tx: Tx, pedidoId: string): Promise<Pedido | null> {
    const filas = await tx.$queryRaw<{ pedido_id: string }[]>`SELECT pedido_id FROM pedidos WHERE pedido_id = ${pedidoId}::uuid FOR UPDATE`;
    return filas.length ? tx.pedido.findUnique({ where: { pedidoId } }) : null;
  }

  private async fichaConocida(tx: Tx, pedidoId: string): Promise<Pedido> {
    const f = await this.ficha(tx, pedidoId);
    if (!f) throw new PedidoDesconocido(pedidoId);
    return f;
  }

  private async avisosDe(tx: Tx, evento: EventoDelPedido): Promise<Aviso[]> {
    switch (evento.event_type) {
      case 'pedido.confirmado.v1':
        return this.confirmado(tx, evento);
      case 'pedido.asignado.v1':
        return this.asignado(tx, evento);
      case 'pedido.listo.v1':
        return this.listo(tx, evento);
      case 'pedido.retirado.v1':
        return this.retirado(tx, evento);
      case 'pedido.entregado.v1':
        return this.entregado(tx, evento);
      case 'pedido.cancelado.v1':
        return this.cancelado(tx, evento);
    }
  }

  private async confirmado(tx: Tx, { payload: p }: PedidoConfirmadoEvento): Promise<Aviso[]> {
    await tx.pedido.createMany({
      data: [{ pedidoId: p.pedido_id, clienteId: p.cliente_id, comercioId: p.comercio_id, entregaCalle: p.direccion_entrega.calle }],
      skipDuplicates: true,
    });
    const resumen = `${productos(p.items.reduce((suma, i) => suma + i.cantidad, 0))} por ${formatearMonto(p.total_centavos, p.moneda)}`;
    return [
      { destinatarioTipo: 'CLIENTE', destinatarioId: p.cliente_id, tipo: 'PEDIDO_RECIBIDO', titulo: 'Recibimos tu pedido', mensaje: `Tu pedido de ${resumen} ya está en manos del comercio.` },
      { destinatarioTipo: 'COMERCIO', destinatarioId: p.comercio_id, tipo: 'PEDIDO_NUEVO', titulo: 'Tienes un pedido nuevo', mensaje: `${resumen}. Entrega en ${p.direccion_entrega.calle}.` },
    ];
  }

  private async asignado(tx: Tx, { payload: p }: PedidoAsignadoEvento): Promise<Aviso[]> {
    const f = await this.fichaConocida(tx, p.pedido_id);
    const asignadoEn = new Date(p.asignado_en);
    // Una asignación más vieja que la que ya se conoce (llegó tarde) no cambia quién lo lleva.
    if (!f.asignadoEn || asignadoEn >= f.asignadoEn) {
      await tx.pedido.update({ where: { pedidoId: p.pedido_id }, data: { repartidorId: p.repartidor_id, asignadoEn } });
    }
    return [
      f.listo
        ? { destinatarioTipo: 'REPARTIDOR', destinatarioId: p.repartidor_id, tipo: 'PEDIDO_ASIGNADO', titulo: 'Tienes un pedido listo para retirar', mensaje: `Ya está listo en el comercio. Entrega en ${f.entregaCalle}.` }
        : { destinatarioTipo: 'REPARTIDOR', destinatarioId: p.repartidor_id, tipo: 'PEDIDO_ASIGNADO', titulo: 'Tienes un pedido para llevar', mensaje: `Ve al comercio; te avisamos cuando esté listo. Entrega en ${f.entregaCalle}.` },
    ];
  }

  private async listo(tx: Tx, { payload: p }: PedidoListoEvento): Promise<Aviso[]> {
    const f = await this.fichaConocida(tx, p.pedido_id);
    await tx.pedido.update({ where: { pedidoId: p.pedido_id }, data: { listo: true } });
    const avisos: Aviso[] = [
      { destinatarioTipo: 'CLIENTE', destinatarioId: f.clienteId, tipo: 'PEDIDO_LISTO', titulo: 'Tu pedido está listo', mensaje: 'El comercio lo terminó; en un momento sale con el repartidor.' },
    ];
    if (f.repartidorId) {
      avisos.push({ destinatarioTipo: 'REPARTIDOR', destinatarioId: f.repartidorId, tipo: 'PEDIDO_PARA_RETIRAR', titulo: 'Pasa a retirar el pedido', mensaje: `El comercio ya lo terminó. Entrega en ${f.entregaCalle}.` });
    }
    return avisos;
  }

  private async retirado(tx: Tx, { payload: p }: PedidoRetiradoEvento): Promise<Aviso[]> {
    const f = await this.fichaConocida(tx, p.pedido_id);
    return [{ destinatarioTipo: 'CLIENTE', destinatarioId: f.clienteId, tipo: 'PEDIDO_EN_CAMINO', titulo: 'Tu pedido va en camino', mensaje: 'El repartidor ya lo retiró. Síguelo en el mapa.' }];
  }

  private async entregado(tx: Tx, { payload: p }: PedidoEntregadoEvento): Promise<Aviso[]> {
    const f = await this.fichaConocida(tx, p.pedido_id);
    return [{ destinatarioTipo: 'CLIENTE', destinatarioId: f.clienteId, tipo: 'PEDIDO_ENTREGADO', titulo: '¡Llegó tu pedido!', mensaje: '¡Buen provecho! Gracias por pedir con Antojo.' }];
  }

  /** Trae al cliente en el evento: no necesita la ficha (puede cancelarse antes de confirmarse). */
  private async cancelado(tx: Tx, { payload: p }: PedidoCanceladoEvento): Promise<Aviso[]> {
    const avisos: Aviso[] = [];
    if (p.motivo !== 'CANCELADO_POR_CLIENTE') {
      avisos.push({ destinatarioTipo: 'CLIENTE', destinatarioId: p.cliente_id, tipo: 'PEDIDO_CANCELADO', titulo: 'Tu pedido se canceló', mensaje: MOTIVO_PARA_EL_CLIENTE[p.motivo] });
    }
    const f = await this.ficha(tx, p.pedido_id);
    if (f?.repartidorId) {
      avisos.push({ destinatarioTipo: 'REPARTIDOR', destinatarioId: f.repartidorId, tipo: 'PEDIDO_CANCELADO', titulo: 'Se canceló el pedido que ibas a retirar', mensaje: 'No pases por el comercio: ya no hay que llevarlo.' });
      await tx.pedido.update({ where: { pedidoId: p.pedido_id }, data: { repartidorId: null } });
    }
    return avisos;
  }

  /**
   * Guarda cada aviso una sola vez (índice único event_id + destinatario) y, por cada aviso nuevo, un envío a cada
   * celular de esa persona que no silenció ese tipo: el fan-out.
   */
  private async guardar(tx: Tx, evento: EventoDelPedido, avisos: Aviso[]) {
    const nuevos: Aviso[] = [];
    const envios = new Map<string, number>();
    for (const a of avisos) {
      const id = randomUUID();
      const { count } = await tx.notificacion.createMany({
        data: [{ id, eventId: evento.event_id, traceId: evento.trace_id, pedidoId: evento.payload.pedido_id, ...a }],
        skipDuplicates: true,
      });
      if (count === 0) continue; // ya avisado (evento repetido)
      nuevos.push(a);
      if (a.destinatarioTipo === 'COMERCIO') continue; // el comercio usa el panel web, no tiene celular

      const silenciado = await tx.preferencia.findUnique({ where: { usuarioId_tipo: { usuarioId: a.destinatarioId, tipo: a.tipo } } });
      if (silenciado && !silenciado.activa) continue;
      const celulares = await tx.dispositivo.findMany({ where: { usuarioId: a.destinatarioId, rol: a.destinatarioTipo }, select: { token: true } });
      if (celulares.length === 0) continue;
      // La hora la pone el servicio, no la base: el enviador compara con el mismo reloj (el de Docker puede ir corrido).
      const ahora = new Date();
      await tx.envio.createMany({
        data: celulares.map((c) => ({ id: randomUUID(), notificacionId: id, token: c.token, creadoEn: ahora, actualizadoEn: ahora, proximoIntentoEn: ahora })),
      });
      envios.set(a.destinatarioId, celulares.length);
    }
    return { avisos: nuevos, envios };
  }
}
