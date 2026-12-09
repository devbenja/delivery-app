import { randomUUID } from 'node:crypto';
import { BadGatewayException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { filaOutbox, type TrabajadorOutbox } from '@delivery/shared';
import { Prisma, type Pago } from '../generated/prisma/client';
import { PASARELA, ErrorPasarela, type Pasarela } from '../pasarela/pasarela';
import { PedidosClient } from '../pedidos/pedidos.client';
import { PrismaService } from '../prisma/prisma.service';
import { IdempotenciaService } from './idempotencia.service';
import { ReembolsosService } from './reembolsos.service';
import { GananciasService } from '../ganancias/ganancias.service';
import type { PagarDto, PagoDto, PropinaDto, PropinasRecibidasDto } from './pagos.types';

export interface ResultadoPagar {
  codigo: number;
  pago: PagoDto;
  /** true si es la respuesta guardada de una solicitud anterior con la misma clave. */
  repetida: boolean;
}

/** (Fase 20) Hasta cuándo se puede dejar propina después de la entrega (igual que calificar). */
export const PLAZO_PROPINA_MS = 7 * 24 * 3_600_000;

const esPagoDuplicado = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export function aDto(p: Pago): PagoDto {
  return {
    id: p.id,
    pedido_id: p.pedidoId,
    cliente_id: p.clienteId,
    concepto: p.concepto,
    repartidor_id: p.repartidorId,
    estado: p.estado,
    monto_centavos: p.montoCentavos,
    moneda: p.moneda,
    tarjeta: p.tarjetaMarca && p.tarjetaUltimos4 ? { marca: p.tarjetaMarca as 'VISA' | 'MASTERCARD', ultimos4: p.tarjetaUltimos4 } : null,
    autorizacion: p.autorizacion,
    motivo_rechazo: p.motivoRechazo as PagoDto['motivo_rechazo'],
    creado_en: p.creadoEn.toISOString(),
    actualizado_en: p.actualizadoEn.toISOString(),
  };
}

@Injectable()
export class PagosService {
  private readonly logger = new Logger(PagosService.name);
  private trabajador?: TrabajadorOutbox;

  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotencia: IdempotenciaService,
    private readonly pedidos: PedidosClient,
    @Inject(PASARELA) private readonly pasarela: Pasarela,
    private readonly reembolsos: ReembolsosService,
    private readonly ganancias: GananciasService,
  ) {}

  /** Lo conecta el módulo: para publicar `pago.aprobado.v1` enseguida en vez de esperar al próximo ciclo. */
  usarTrabajador(trabajador: TrabajadorOutbox) {
    this.trabajador = trabajador;
  }

  /**
   * Cobra un pedido una sola vez por Idempotency-Key:
   * 1. reclama la clave (o devuelve la respuesta guardada);
   * 2. lee el pedido de pedidos (el monto sale de ahí) y crea el pago PENDIENTE;
   * 3. le pide el cobro a la pasarela usando el id del pago como referencia;
   * 4. guarda el resultado en el pago y la respuesta en la clave.
   */
  async pagar(clienteId: string, clave: string, cuerpo: PagarDto, authorization: string): Promise<ResultadoPagar> {
    return this.procesar(clienteId, clave, IdempotenciaService.huella(cuerpo), cuerpo.token_tarjeta, () =>
      this.crearPendiente(clienteId, clave, cuerpo.pedido_id, authorization),
    );
  }

  /**
   * (Fase 20) La propina: el mismo recorrido idempotente que un pago, pero solo para un pedido propio ENTREGADO
   * (hasta 7 días después), por el monto que eligió el cliente y a nombre del repartidor que lo entregó.
   */
  async dejarPropina(clienteId: string, clave: string, cuerpo: PropinaDto, authorization: string): Promise<ResultadoPagar> {
    return this.procesar(clienteId, clave, IdempotenciaService.huellaPropina(cuerpo), cuerpo.token_tarjeta, () =>
      this.crearPropinaPendiente(clienteId, clave, cuerpo, authorization),
    );
  }

  /** Las propinas aprobadas del repartidor: el total y las 50 más nuevas. */
  async propinasRecibidas(repartidorId: string): Promise<PropinasRecibidasDto> {
    const donde = { repartidorId, concepto: 'PROPINA', estado: 'APROBADO' } as const;
    const [total, ultimas] = await Promise.all([
      this.prisma.pago.aggregate({ where: donde, _sum: { montoCentavos: true }, _count: true }),
      this.prisma.pago.findMany({ where: donde, orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }], take: 50 }),
    ]);
    return {
      moneda: ultimas[0]?.moneda ?? 'NIO',
      total_centavos: total._sum.montoCentavos ?? 0,
      cantidad: total._count,
      propinas: ultimas.map((p) => ({ pago_id: p.id, pedido_id: p.pedidoId, monto_centavos: p.montoCentavos, recibida_en: p.creadoEn.toISOString() })),
    };
  }

  /**
   * Cobra una sola vez por Idempotency-Key (vale para pagos y propinas):
   * 1. reclama la clave (o devuelve la respuesta guardada);
   * 2. crea el pago PENDIENTE (`crear`);
   * 3. le pide el cobro a la pasarela usando el id del pago como referencia;
   * 4. guarda el resultado en el pago y la respuesta en la clave.
   */
  private async procesar(clienteId: string, clave: string, huella: string, token: string, crear: () => Promise<Pago>): Promise<ResultadoPagar> {
    const reclamo = await this.idempotencia.reclamar(clienteId, clave, huella);
    if (reclamo.tipo === 'repetir') return { codigo: reclamo.codigo, pago: reclamo.respuesta as PagoDto, repetida: true };

    let pago: Pago;
    if (reclamo.tipo === 'retomar') {
      pago = await this.prisma.pago.findUniqueOrThrow({ where: { id: reclamo.pagoId } });
    } else {
      try {
        pago = await crear();
      } catch (err) {
        // Todavía no se intentó cobrar: se libera la clave para que el cliente pueda volver a usarla.
        await this.idempotencia.olvidar(clienteId, clave);
        throw err;
      }
    }

    // Si un intento anterior llegó a guardar el resultado pero no la respuesta, no se vuelve a cobrar.
    if (pago.estado === 'PENDIENTE') pago = await this.cobrar(pago, token, clienteId, clave);

    const dto = aDto(pago);
    await this.idempotencia.completar(clienteId, clave, 201, dto);
    return { codigo: 201, pago: dto, repetida: false };
  }

  async obtener(pagoId: string, quien: { sub: string; rol: string }): Promise<PagoDto | undefined> {
    const pago = await this.prisma.pago.findUnique({ where: { id: pagoId } });
    if (!pago || (quien.rol !== 'ADMIN' && pago.clienteId !== quien.sub)) return undefined;
    return aDto(pago);
  }

  private async crearPendiente(clienteId: string, clave: string, pedidoId: string, authorization: string): Promise<Pago> {
    const pedido = await this.pedidos.obtener(pedidoId, authorization);
    // Defensa extra: aunque pedidos ya filtra por dueño, el pago se hace solo a nombre propio.
    if (!pedido || pedido.cliente_id !== clienteId) throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    // Saga (docs/adr/004-saga-del-pedido.md): solo se cobra con el stock ya reservado.
    if (pedido.estado !== 'PENDIENTE_PAGO') {
      throw new ConflictException(`El pedido ${pedidoId} no se puede pagar: está ${pedido.estado}`);
    }
    // Pedidos puede tardar un instante en mostrarlo cancelado; la cancelación que ya llegó acá manda.
    if (await this.reembolsos.estaCancelado(pedidoId)) {
      throw new ConflictException(`El pedido ${pedidoId} no se puede pagar: está CANCELADO`);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const pago = await tx.pago.create({
          data: {
            id: randomUUID(),
            pedidoId,
            clienteId,
            estado: 'PENDIENTE',
            montoCentavos: pedido.total_centavos,
            // (Fase 21) Para anotar en el libro la ganancia de la entrega, cuando llegue pedido.entregado.v1.
            costoEnvioCentavos: pedido.costo_envio_centavos ?? null,
            moneda: pedido.moneda,
          },
        });
        await this.idempotencia.vincularPago(tx, clienteId, clave, pago.id);
        return pago;
      });
    } catch (err) {
      // El índice único parcial: ya hay un pago en curso o aprobado para este pedido (otra clave).
      if (esPagoDuplicado(err)) throw new ConflictException(`El pedido ${pedidoId} ya tiene un pago en curso o aprobado`);
      throw err;
    }
  }

  private async crearPropinaPendiente(clienteId: string, clave: string, cuerpo: PropinaDto, authorization: string): Promise<Pago> {
    const pedido = await this.pedidos.obtener(cuerpo.pedido_id, authorization);
    if (!pedido || pedido.cliente_id !== clienteId) throw new NotFoundException(`No existe el pedido ${cuerpo.pedido_id}`);
    if (pedido.estado !== 'ENTREGADO' || !pedido.repartidor_id || !pedido.entregado_en) {
      throw new ConflictException(`El pedido ${cuerpo.pedido_id} todavía no se entregó (está ${pedido.estado}): la propina es después de la entrega`);
    }
    if (Date.now() - Date.parse(pedido.entregado_en) > PLAZO_PROPINA_MS) {
      throw new ConflictException(`Pasaron más de 7 días desde la entrega del pedido ${cuerpo.pedido_id}`);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const pago = await tx.pago.create({
          data: {
            id: randomUUID(),
            pedidoId: cuerpo.pedido_id,
            clienteId,
            concepto: 'PROPINA',
            repartidorId: pedido.repartidor_id,
            estado: 'PENDIENTE',
            montoCentavos: cuerpo.monto_centavos,
            moneda: pedido.moneda,
          },
        });
        await this.idempotencia.vincularPago(tx, clienteId, clave, pago.id);
        return pago;
      });
    } catch (err) {
      if (esPagoDuplicado(err)) throw new ConflictException(`El pedido ${cuerpo.pedido_id} ya tiene una propina en curso o aprobada`);
      throw err;
    }
  }

  private async cobrar(pago: Pago, token: string, clienteId: string, clave: string): Promise<Pago> {
    let resultado;
    try {
      resultado = await this.pasarela.cobrar({ referencia: pago.id, token, montoCentavos: pago.montoCentavos, moneda: pago.moneda });
    } catch (err) {
      if (!(err instanceof ErrorPasarela)) throw err;
      // No sabemos si cobró: el pago queda PENDIENTE y la clave se suelta para que el reintento lo retome
      // (con la misma referencia, la pasarela no cobra dos veces).
      this.logger.warn(`Pago ${pago.id}: ${err.message}`);
      await this.idempotencia.soltar(clienteId, clave);
      throw new BadGatewayException('La pasarela de pagos no respondió. Reintenta con la misma Idempotency-Key.');
    }

    if (resultado.estado === 'RECHAZADO') {
      return this.prisma.pago.update({
        where: { id: pago.id },
        data: { estado: 'RECHAZADO', tarjetaMarca: resultado.tarjeta?.marca, tarjetaUltimos4: resultado.tarjeta?.ultimos4, motivoRechazo: resultado.motivo },
      });
    }

    // Una propina aprobada no tiene evento: la saga del pedido no se entera, y no hay nada que reembolsar.
    // (Fase 21) Su asiento en el libro va en la MISMA transacción: no hay propina aprobada sin anotar, ni al revés.
    if (pago.concepto === 'PROPINA') {
      const aprobada = await this.prisma.$transaction(async (tx) => {
        const actualizada = await tx.pago.update({
          where: { id: pago.id },
          data: { estado: 'APROBADO', tarjetaMarca: resultado.tarjeta.marca, tarjetaUltimos4: resultado.tarjeta.ultimos4, autorizacion: resultado.autorizacion },
        });
        await this.ganancias.anotarPropina(tx, actualizada);
        return actualizada;
      });
      this.logger.log(`Propina ${pago.id}: ${pago.montoCentavos} centavos para el repartidor ${pago.repartidorId} (pedido ${pago.pedidoId})`);
      return aprobada;
    }

    // Aprobado: el pago y su evento en la MISMA transacción (outbox), como en pedidos.
    const aprobado = await this.prisma.$transaction(async (tx) => {
      const actualizado = await tx.pago.update({
        where: { id: pago.id },
        data: { estado: 'APROBADO', tarjetaMarca: resultado.tarjeta.marca, tarjetaUltimos4: resultado.tarjeta.ultimos4, autorizacion: resultado.autorizacion },
      });
      await tx.outboxEvent.create({
        data: filaOutbox({
          eventType: 'pago.aprobado.v1',
          aggregateType: 'pago',
          aggregateId: pago.id,
          payload: { pago_id: pago.id, pedido_id: pago.pedidoId, cliente_id: pago.clienteId, monto_centavos: pago.montoCentavos, moneda: pago.moneda },
        }),
      });
      return actualizado;
    });
    this.trabajador?.avisar();

    // Si el pedido se canceló MIENTRAS se cobraba, el dinero vuelve ya (si esto falla, lo retoma el barrido).
    await this.reembolsos.reembolsarSiCancelado(pago.pedidoId).catch((err: Error) => this.logger.warn(`Reembolso pendiente del pedido ${pago.pedidoId}: ${err.message}`));
    return this.prisma.pago.findUniqueOrThrow({ where: { id: aprobado.id } });
  }
}
