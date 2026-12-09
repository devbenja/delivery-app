import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CotizacionRechazada, filaOutbox, NoProcesable, type Sobre, ValidacionFallida, traceparentActual, VerificadorCotizacion } from '@delivery/shared';
import type { EstadoPedido, Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { type Canje, CuponesService } from '../cupones/cupones.service';
import { aCalificacionDto, aPedidoDto, CON_DETALLE, datosDelPedido, sobrePedidoCreado } from './pedidos.mapper';
import { codificarCursor, type Marcapaginas } from './cursor';
import { anterioresA, origenesDe, puedePasar } from './maquina-estados';
import {
  CalificacionDto,
  CalificarPedidoDto,
  CrearPedidoDto,
  MotivoCancelacion,
  PEDIDO_CALIFICADO_V1,
  PEDIDO_CANCELADO_V1,
  PEDIDO_CONFIRMADO_V1,
  PEDIDO_CREADO_V1,
  PEDIDO_LISTO_V1,
  PaginaPedidosDto,
  PedidoDto,
  MetricasDelDiaDto, ResumenDelDiaDto,
} from './pedidos.types';

const MAX_INT_POSTGRES = 2_147_483_647;
/** El cliente puede cancelar mientras todavía no hay un pago aprobado. */
const CANCELABLE: EstadoPedido[] = ['CREADO', 'PENDIENTE_PAGO'];
/** Pagados y todavía sin entregar: los que el comercio tiene "en la cocina" (GET /pedidos/activos). */
const ACTIVOS: EstadoPedido[] = ['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO'];
const MAX_ACTIVOS = 100;
/** (Fase 20) Hasta cuándo se puede calificar un pedido después de entregarlo. */
export const PLAZO_CALIFICAR_MS = 7 * 24 * 3_600_000;

export type ResultadoCalificar =
  | { tipo: 'ok'; calificacion: CalificacionDto }
  | { tipo: 'no-existe' }
  | { tipo: 'no-se-puede'; motivo: string };

/** Lo que se guarda junto con un cambio de estado. */
type DatosExtra = { motivoCancelacion?: MotivoCancelacion; repartidorId?: string; entregadoEn?: Date };

const esClaveRepetida = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/**
 * Managua está en UTC−6 todo el año (Nicaragua no usa horario de verano): el día local empieza a las 06:00 UTC.
 * Ver docs/adr/003-mercado-inicial-managua.md.
 */
export const ZONA_HORARIA = 'America/Managua';
const DESFASE_MANAGUA_MS = 6 * 3_600_000;
const DIA_MS = 24 * 3_600_000;

/** De 00:00 a 24:00 en Managua del día `fecha` (AAAA-MM-DD), como instantes UTC. */
const diaDeManagua = (fecha: string) => {
  const inicio = new Date(Date.parse(`${fecha}T00:00:00Z`) + DESFASE_MANAGUA_MS);
  return { inicio, fin: new Date(inicio.getTime() + DIA_MS) };
};

/** "Hoy" en Managua, como AAAA-MM-DD. */
export const hoyEnManagua = (ahora = Date.now()): string => new Date(ahora - DESFASE_MANAGUA_MS).toISOString().slice(0, 10);

/**
 * Quién pide el historial: el cliente ve los suyos; el comercio, los de su negocio que se llegaron a pagar;
 * el administrador (v0.7.0), todos.
 */
export type Solicitante = { rol: 'CLIENTE' | 'COMERCIO' | 'ADMIN'; id: string };

export interface FiltrosHistorial {
  estados?: EstadoPedido[];
  desde?: Date;
  hasta?: Date;
  limite: number;
  cursor?: Marcapaginas;
}

/**
 * Lo que puede hacer el comercio con un pedido de su negocio. Es más estricto que la tabla de la máquina
 * de estados: la tabla permite CREADO → CANCELADO, pero eso lo decide el cliente o la saga, no el comercio.
 */
const ACCIONES_COMERCIO = {
  aceptar: { desde: ['CONFIRMADO'], a: 'EN_PREPARACION' },
  rechazar: { desde: ['CONFIRMADO'], a: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO' },
  listo: { desde: ['EN_PREPARACION'], a: 'LISTO_PARA_RETIRO' },
} as const satisfies Record<string, { desde: EstadoPedido[]; a: EstadoPedido; motivo?: MotivoCancelacion }>;

export type AccionComercio = keyof typeof ACCIONES_COMERCIO;

type Tx = Prisma.TransactionClient;

export type ResultadoCancelar = { tipo: 'cancelado'; pedido: PedidoDto } | { tipo: 'no-existe' } | { tipo: 'no-cancelable'; estado: string };
export type ResultadoAccion = { tipo: 'ok'; pedido: PedidoDto } | { tipo: 'no-existe' } | { tipo: 'invalido'; estado: string };

/**
 * Un evento que llegó antes de tiempo (p. ej. la entrega antes que el retiro, porque el retiro quedó en la
 * sala de espera). No es un error del evento: se reintenta, y para entonces el paso anterior ya se aplicó.
 */
export class EventoAdelantado extends Error {}

/** Lo que llega de catálogo y de pagos (contracts/events/catalogo.asyncapi.yaml y pagos.asyncapi.yaml). */
export interface StockReservado {
  pedido_id: string;
}
export interface StockRechazado {
  pedido_id: string;
  motivo: 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO' | 'COMERCIO_CERRADO';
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
  /** Solo la clave pública de despacho: pedidos puede leer cotizaciones, nunca fabricarlas. */
  private readonly cotizaciones: VerificadorCotizacion;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly cupones: CuponesService,
  ) {
    this.cotizaciones = new VerificadorCotizacion(config.cotizacionPublicKeyPem);
  }

  /**
   * El costo de envío sale de la cotización firmada por despacho, sin llamarlo (docs/adr/010-cotizacion-de-envio.md):
   * la firma prueba que la hizo despacho y que nadie cambió el precio. Además debe ser de ESTE pedido.
   */
  private async costoDeEnvio(dto: CrearPedidoDto): Promise<number> {
    let c;
    try {
      c = await this.cotizaciones.verificar(dto.cotizacion_envio);
    } catch (e) {
      if (e instanceof CotizacionRechazada) throw new NoProcesable(e.vencida ? 'Cotización vencida' : 'Cotización inválida', e.message);
      throw e;
    }
    const distinto =
      c.sub !== dto.cliente_id ? 'es de otro cliente'
      : c.comercio_id !== dto.comercio_id ? 'es de otro comercio'
      : c.destino.lat !== dto.direccion_entrega.lat || c.destino.lng !== dto.direccion_entrega.lng ? 'es de otro destino'
      : c.moneda !== dto.moneda ? `está en ${c.moneda} y el pedido en ${dto.moneda}`
      : null;
    if (distinto) throw new NoProcesable('Cotización inválida', `La cotización de envío ${distinto}: pide una nueva`);
    return c.costo_envio_centavos;
  }

  /**
   * Guarda el pedido y su evento en la outbox dentro de UNA transacción:
   * o se guardan los dos, o no se guarda ninguno. Publicar en RabbitMQ es trabajo del OutboxWorker.
   */
  async crear(dto: CrearPedidoDto, traceId: string): Promise<PedidoDto> {
    const subtotalCentavos = dto.items.reduce((suma, i) => suma + i.cantidad * i.precio_unitario_centavos, 0);
    const costoEnvioCentavos = await this.costoDeEnvio(dto);
    if (subtotalCentavos + costoEnvioCentavos > MAX_INT_POSTGRES) {
      throw new ValidacionFallida([{ campo: 'items', mensaje: 'el total del pedido supera el máximo permitido' }]);
    }

    const ahora = new Date();
    return this.prisma.$transaction(async (tx) => {
      // (Fase 22) El cupón se canjea en ESTA transacción, con su fila bloqueada: si no sirve, no se guarda el pedido.
      // El descuento sale solo de los productos y siempre queda algo que cobrar (el envío, o al menos 1 centavo).
      let canje: Canje | null = null;
      if (dto.codigo_cupon) {
        canje = await this.cupones.reservar(tx, {
          codigo: dto.codigo_cupon,
          clienteId: dto.cliente_id,
          comercioId: dto.comercio_id,
          subtotalCentavos,
          maximoCentavos: subtotalCentavos + costoEnvioCentavos - 1,
        });
      }
      const descuentoCentavos = canje?.descuentoCentavos ?? 0;
      const totalCentavos = subtotalCentavos - descuentoCentavos + costoEnvioCentavos;

      const pedido = await tx.pedido.create({
        data: {
          id: randomUUID(),
          clienteId: dto.cliente_id,
          comercioId: dto.comercio_id,
          subtotalCentavos,
          costoEnvioCentavos,
          totalCentavos,
          descuentoCentavos,
          codigoCupon: canje?.cupon.codigo ?? null,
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
        include: CON_DETALLE,
      });
      if (canje) await this.cupones.anotar(tx, canje, pedido.id, dto.cliente_id);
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
    const pedido = await this.prisma.pedido.findUnique({ where: { id }, include: CON_DETALLE });
    return pedido ? aPedidoDto(pedido) : null;
  }

  /** Los pedidos pagados y sin entregar del comercio, del más viejo al más nuevo. */
  async activosDelComercio(comercioId: string): Promise<PedidoDto[]> {
    const pedidos = await this.prisma.pedido.findMany({
      where: { comercioId, estado: { in: ACTIVOS } },
      orderBy: [{ creadoEn: 'asc' }, { id: 'asc' }],
      take: MAX_ACTIVOS,
      include: CON_DETALLE,
    });
    return pedidos.map(aPedidoDto);
  }

  // ───────────────────────── Historial (Fase 13) ─────────────────────────

  /**
   * Una página del historial, del más nuevo al más viejo. Se pide un pedido de más (`limite + 1`) para saber si
   * hay otra página sin contar todo: si vino, la página termina en el anterior y ese es el marcapáginas.
   */
  async historial(quien: Solicitante, f: FiltrosHistorial): Promise<PaginaPedidosDto> {
    const condiciones: Prisma.PedidoWhereInput[] = [];
    if (quien.rol === 'CLIENTE') condiciones.push({ clienteId: quien.id });
    else if (quien.rol === 'COMERCIO') {
      // Al comercio solo le llegan los pedidos pagados: los cancelados antes del pago nunca los vio.
      condiciones.push({ comercioId: quien.id });
      condiciones.push({ OR: [{ estado: { in: [...ACTIVOS, 'ENTREGADO'] } }, { estado: 'CANCELADO', motivoCancelacion: 'RECHAZADO_POR_COMERCIO' }] });
    }
    if (f.estados) condiciones.push({ estado: { in: f.estados } });
    if (f.desde || f.hasta) condiciones.push({ creadoEn: { gte: f.desde, lt: f.hasta } });
    if (f.cursor) {
      // "Después del marcapáginas" en el orden (creado_en DESC, id DESC): más viejo, o igual de viejo con id menor.
      const { creadoEn, id } = f.cursor;
      condiciones.push({ OR: [{ creadoEn: { lt: creadoEn } }, { creadoEn, id: { lt: id } }] });
    }

    const filas = await this.prisma.pedido.findMany({
      where: { AND: condiciones },
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: f.limite + 1,
      include: CON_DETALLE,
    });
    const pagina = filas.slice(0, f.limite);
    const hayMas = filas.length > f.limite;
    const ultimo = pagina[pagina.length - 1];
    return {
      pedidos: pagina.map(aPedidoDto),
      siguiente_cursor: hayMas && ultimo ? codificarCursor({ creadoEn: ultimo.creadoEn, id: ultimo.id }) : null,
    };
  }

  /** Las métricas de toda la plataforma: pedidos **creados** ese día en Managua, de todos los comercios (v0.7.0). */
  async metricasDelDia(fecha: string): Promise<MetricasDelDiaDto> {
    const { inicio, fin } = diaDeManagua(fecha);
    const grupos = await this.prisma.pedido.groupBy({
      by: ['estado', 'motivoCancelacion'],
      where: { creadoEn: { gte: inicio, lt: fin } },
      _count: { _all: true },
      _sum: { totalCentavos: true, costoEnvioCentavos: true },
    });

    const m: MetricasDelDiaDto = {
      fecha,
      zona_horaria: ZONA_HORARIA,
      // La plataforma opera en un solo mercado (Managua): todo en córdobas (docs/adr/003-mercado-inicial-managua.md).
      moneda: 'NIO',
      creados: 0,
      esperando_pago: 0,
      en_curso: 0,
      entregados: 0,
      cancelados: 0,
      cancelados_por_motivo: {},
      facturado_centavos: 0,
      envio_centavos: 0,
      ticket_promedio_centavos: 0,
    };
    for (const g of grupos) {
      const n = g._count._all;
      m.creados += n;
      if (g.estado === 'CREADO' || g.estado === 'PENDIENTE_PAGO') m.esperando_pago += n;
      else if (ACTIVOS.includes(g.estado)) m.en_curso += n;
      else if (g.estado === 'ENTREGADO') {
        m.entregados += n;
        m.facturado_centavos += g._sum.totalCentavos ?? 0;
        m.envio_centavos += g._sum.costoEnvioCentavos ?? 0;
      } else if (g.estado === 'CANCELADO') {
        m.cancelados += n;
        const motivo = g.motivoCancelacion as MotivoCancelacion | null;
        if (motivo) m.cancelados_por_motivo[motivo] = (m.cancelados_por_motivo[motivo] ?? 0) + n;
      }
    }
    m.ticket_promedio_centavos = m.entregados ? Math.round(m.facturado_centavos / m.entregados) : 0;
    return m;
  }

  /** Cuenta los pedidos del comercio **creados** ese día (00:00 a 24:00 en Managua). `fecha` = AAAA-MM-DD. */
  async resumenDelDia(comercioId: string, fecha: string): Promise<ResumenDelDiaDto> {
    const { inicio, fin } = diaDeManagua(fecha);
    const grupos = await this.prisma.pedido.groupBy({
      by: ['estado', 'motivoCancelacion', 'moneda'],
      where: { comercioId, creadoEn: { gte: inicio, lt: fin } },
      _count: { _all: true },
      // Lo vendido por el comercio son los productos: el envío no es suyo (v0.6.0).
      _sum: { subtotalCentavos: true },
    });

    let entregados = 0;
    let total = 0;
    let enCurso = 0;
    let rechazados = 0;
    let moneda: string | undefined;
    for (const g of grupos) {
      if (g.estado === 'ENTREGADO') {
        entregados += g._count._all;
        total += g._sum.subtotalCentavos ?? 0;
        moneda ??= g.moneda;
      } else if (ACTIVOS.includes(g.estado)) enCurso += g._count._all;
      else if (g.estado === 'CANCELADO' && g.motivoCancelacion === 'RECHAZADO_POR_COMERCIO') rechazados += g._count._all;
    }
    // Un comercio cobra en una sola moneda; sin ventas ese día, la del mercado (NIO).
    return { fecha, zona_horaria: ZONA_HORARIA, moneda: moneda ?? 'NIO', entregados, total_vendido_centavos: total, en_curso: enCurso, rechazados };
  }

  // ───────────────────────── Lo que hace el comercio ─────────────────────────

  /**
   * Aceptar, rechazar o marcar listo un pedido del comercio. Repetir la misma acción devuelve el pedido
   * tal como quedó (idempotente); cualquier otro estado → 'invalido' (409).
   */
  async accionDelComercio(comercioId: string, pedidoId: string, accion: AccionComercio, traceId: string): Promise<ResultadoAccion> {
    const regla: { desde: readonly EstadoPedido[]; a: EstadoPedido; motivo?: MotivoCancelacion } = ACCIONES_COMERCIO[accion];
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.pedido.findUnique({ where: { id: pedidoId } });
      // Un pedido de otro comercio responde igual que uno inexistente.
      if (!actual || actual.comercioId !== comercioId) return { tipo: 'no-existe' as const };

      let cambio: boolean;
      if (regla.a === 'CANCELADO') {
        cambio = await this.cancelar(tx, pedidoId, [...regla.desde], regla.motivo!, traceId);
      } else {
        cambio = await this.pasar(tx, pedidoId, regla.desde, regla.a);
        if (cambio && regla.a === 'LISTO_PARA_RETIRO') await this.publicarListo(tx, pedidoId, traceId);
      }

      const pedido = aPedidoDto(await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: CON_DETALLE }));
      const yaEstaba = pedido.estado === regla.a && (regla.motivo === undefined || pedido.motivo_cancelacion === regla.motivo);
      if (cambio) this.logger.log(`Pedido ${pedidoId}: el comercio lo marcó ${regla.a}`);
      if (cambio || yaEstaba) return { tipo: 'ok' as const, pedido };
      return { tipo: 'invalido' as const, estado: pedido.estado };
    });
  }

  // ───────────────────────── La saga ─────────────────────────

  /** Catálogo reservó el stock: CREADO → PENDIENTE_PAGO (ya se puede pagar). */
  async stockReservado(evento: Sobre<StockReservado>): Promise<void> {
    const cambio = await this.pasar(this.prisma, evento.payload.pedido_id, ['CREADO'], 'PENDIENTE_PAGO');
    this.registrar(cambio ? 1 : 0, evento.payload.pedido_id, 'stock reservado → PENDIENTE_PAGO');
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
      if (!(await this.pasar(tx, pedidoId, ['PENDIENTE_PAGO'], 'CONFIRMADO'))) return false;
      const pedido = aPedidoDto(await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: CON_DETALLE }));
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

  /** Despacho avisa que el repartidor retiró el pedido: LISTO_PARA_RETIRO → EN_CAMINO. */
  async pedidoRetirado(evento: Sobre<{ pedido_id: string; repartidor_id: string }>): Promise<void> {
    await this.avanzarPorEvento(evento.payload.pedido_id, 'EN_CAMINO', `retirado por ${evento.payload.repartidor_id}`);
  }

  /** Despacho avisa que el repartidor lo entregó: EN_CAMINO → ENTREGADO. */
  async pedidoEntregado(evento: Sobre<{ pedido_id: string; repartidor_id: string; entregado_en: string }>): Promise<void> {
    const { pedido_id, repartidor_id, entregado_en } = evento.payload;
    // (Fase 20) Se guarda quién lo entregó y cuándo: lo usan la calificación y la propina.
    await this.avanzarPorEvento(pedido_id, 'ENTREGADO', `entregado por ${repartidor_id}`, { repartidorId: repartidor_id, entregadoEn: new Date(entregado_en) });
  }

  // ───── Calificaciones (v0.8.0, docs/adr/016-calificaciones-y-propinas.md) ─────

  /**
   * Una sola vez por pedido entregado, hasta 7 días después. La calificación y `pedido.calificado.v1` se guardan
   * en la misma transacción (outbox). Si dos llegan juntas, la clave primaria (el pedido) deja pasar una sola.
   */
  async calificar(clienteId: string, pedidoId: string, cuerpo: CalificarPedidoDto, traceId: string): Promise<ResultadoCalificar> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const pedido = await tx.pedido.findUnique({ where: { id: pedidoId }, include: { calificacion: true } });
        if (!pedido || pedido.clienteId !== clienteId) return { tipo: 'no-existe' as const };
        if (pedido.calificacion) return { tipo: 'no-se-puede' as const, motivo: 'ya está calificado' };
        if (pedido.estado !== 'ENTREGADO' || !pedido.repartidorId || !pedido.entregadoEn) {
          return { tipo: 'no-se-puede' as const, motivo: `todavía no se entregó (está ${pedido.estado})` };
        }
        if (Date.now() - pedido.entregadoEn.getTime() > PLAZO_CALIFICAR_MS) {
          return { tipo: 'no-se-puede' as const, motivo: 'pasaron más de 7 días desde la entrega' };
        }

        const c = await tx.calificacion.create({
          data: {
            pedidoId,
            clienteId,
            comercioId: pedido.comercioId,
            repartidorId: pedido.repartidorId,
            estrellasComercio: cuerpo.comercio.estrellas,
            comentarioComercio: cuerpo.comercio.comentario ?? null,
            estrellasRepartidor: cuerpo.repartidor.estrellas,
            comentarioRepartidor: cuerpo.repartidor.comentario ?? null,
          },
        });
        // Solo las estrellas: los comentarios se quedan en pedidos.
        await tx.outboxEvent.create({
          data: filaOutbox({
            eventType: PEDIDO_CALIFICADO_V1,
            aggregateType: 'pedido',
            aggregateId: pedidoId,
            traceId,
            ocurrioEn: c.creadaEn,
            payload: {
              pedido_id: pedidoId,
              comercio_id: c.comercioId,
              repartidor_id: c.repartidorId,
              estrellas_comercio: c.estrellasComercio,
              estrellas_repartidor: c.estrellasRepartidor,
              calificado_en: c.creadaEn.toISOString(),
            },
          }),
        });
        this.logger.log(`Pedido ${pedidoId}: calificado (comercio ${c.estrellasComercio}★, repartidor ${c.estrellasRepartidor}★)`);
        return { tipo: 'ok' as const, calificacion: aCalificacionDto(c) };
      });
    } catch (err) {
      // Otra solicitud la creó entre la lectura y la escritura.
      if (esClaveRepetida(err)) return { tipo: 'no-se-puede', motivo: 'ya está calificado' };
      throw err;
    }
  }

  /** La calificación de un pedido, con el cliente dueño para filtrar (`undefined` = no existe o no se ve). */
  async calificacionDe(pedidoId: string): Promise<{ clienteId: string; calificacion: CalificacionDto } | undefined> {
    const c = await this.prisma.calificacion.findUnique({ where: { pedidoId } });
    return c ? { clienteId: c.clienteId, calificacion: aCalificacionDto(c) } : undefined;
  }

  /** El cliente cancela su pedido antes de pagarlo. Repetirlo devuelve el mismo pedido cancelado. */
  async cancelarPorCliente(clienteId: string, pedidoId: string, traceId: string): Promise<ResultadoCancelar> {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.pedido.findUnique({ where: { id: pedidoId } });
      // Un pedido ajeno responde igual que uno inexistente.
      if (!actual || actual.clienteId !== clienteId) return { tipo: 'no-existe' as const };

      const cancelado = await this.cancelar(tx, pedidoId, CANCELABLE, 'CANCELADO_POR_CLIENTE', traceId);
      const pedido = aPedidoDto(await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: CON_DETALLE }));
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

  // ───────────────────────── La máquina de estados ─────────────────────────

  /**
   * El único lugar que cambia el estado: "pásalo a `a` solo si sigue en uno de `desde`" (un UPDATE condicional,
   * así dos cambios a la vez no pueden ganar los dos). Antes verifica contra la tabla de la máquina de estados:
   * pedir un salto que la tabla no permite es un error de programación, no del usuario.
   */
  private async pasar(
    db: Tx | PrismaService,
    pedidoId: string,
    desde: readonly EstadoPedido[],
    a: EstadoPedido,
    extra: DatosExtra = {},
  ): Promise<boolean> {
    const prohibido = desde.find((d) => !puedePasar(d, a));
    if (prohibido) throw new Error(`La máquina de estados no permite ${prohibido} → ${a}`);
    const { count } = await db.pedido.updateMany({ where: { id: pedidoId, estado: { in: [...desde] } }, data: { estado: a, ...extra } });
    return count === 1;
  }

  /**
   * Para los eventos de despacho: si el pedido no estaba en el estado de origen, o ya pasó (evento repetido →
   * se ignora), o todavía no llegó (evento adelantado → se reintenta desde la sala de espera).
   */
  private async avanzarPorEvento(pedidoId: string, a: EstadoPedido, que: string, extra: DatosExtra = {}): Promise<void> {
    const desde = origenesDe(a);
    if (await this.pasar(this.prisma, pedidoId, desde, a, extra)) return this.registrar(1, pedidoId, `${que} → ${a}`);

    const actual = await this.prisma.pedido.findUnique({ where: { id: pedidoId }, select: { estado: true } });
    const antes = new Set(desde.flatMap(anterioresA));
    if (actual && antes.has(actual.estado)) {
      throw new EventoAdelantado(`Pedido ${pedidoId}: ${que} llegó con el pedido todavía ${actual.estado}; se reintenta`);
    }
    this.registrar(0, pedidoId, `${que} → ${a}`);
  }

  /** Guarda `pedido.listo.v1` en la outbox (misma transacción que el cambio a LISTO_PARA_RETIRO). */
  private async publicarListo(tx: Tx, pedidoId: string, traceId: string) {
    const pedido = await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId } });
    await tx.outboxEvent.create({
      data: filaOutbox({
        eventType: PEDIDO_LISTO_V1,
        aggregateType: 'pedido',
        aggregateId: pedidoId,
        traceId,
        ocurrioEn: pedido.actualizadoEn,
        payload: {
          pedido_id: pedidoId,
          cliente_id: pedido.clienteId,
          comercio_id: pedido.comercioId,
          listo_en: pedido.actualizadoEn.toISOString(),
        },
      }),
    });
  }

  /** Pasa a CANCELADO si el pedido sigue en uno de `desde`, y guarda `pedido.cancelado.v1` en la outbox. */
  private async cancelar(tx: Tx, pedidoId: string, desde: EstadoPedido[], motivo: MotivoCancelacion, traceId?: string): Promise<boolean> {
    if (!(await this.pasar(tx, pedidoId, desde, 'CANCELADO', { motivoCancelacion: motivo }))) return false;
    // (Fase 22) Si usó un cupón, el uso vuelve, en la misma transacción que la cancelación.
    await this.cupones.devolver(tx, pedidoId);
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
