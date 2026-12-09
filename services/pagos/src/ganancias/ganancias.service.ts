// El libro contable de las ganancias (contracts/api/pagos.openapi.yaml v0.4.0, docs/adr/017-libro-contable.md).
// Solo se agregan asientos: la base impide editarlos o borrarlos y comprueba que cada uno sume cero.
import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Sobre } from '@delivery/shared';
import { Prisma, type Pago } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { CUENTA, diaEnManagua, diasAntes, movimientosDeEntrega, movimientosDePropina, movimientosDeReversa, ZONA_HORARIA, type MovimientoNuevo } from './libro';

export interface PedidoEntregado {
  pedido_id: string;
  repartidor_id: string;
  entregado_en: string;
}

type Tx = Prisma.TransactionClient;
type AsientoConMovimientos = Prisma.AsientoGetPayload<{ include: { movimientos: true } }>;

export interface AsientoDto {
  id: string;
  tipo: 'ENTREGA' | 'PROPINA';
  pedido_id: string;
  repartidor_id: string;
  moneda: string;
  revierte_a: string | null;
  motivo: string | null;
  creado_en: string;
  movimientos: { cuenta: string; monto_centavos: number }[];
}

export interface MisGananciasDto {
  moneda: string;
  zona_horaria: string;
  saldo_centavos: number;
  hoy_centavos: number;
  por_dia: { dia: string; total_centavos: number; entregas: number; propinas: number }[];
  movimientos: { asiento_id: string; tipo: 'ENTREGA' | 'PROPINA'; pedido_id: string; monto_centavos: number; revierte_a: string | null; creado_en: string }[];
}

export interface ReporteGananciasDto {
  moneda: string;
  zona_horaria: string;
  desde: string;
  hasta: string;
  cuadra: boolean;
  totales: { envios_centavos: number; comisiones_centavos: number; propinas_centavos: number; a_repartidores_centavos: number };
  repartidores: { repartidor_id: string; entregas: number; envios_centavos: number; propinas_centavos: number; total_centavos: number }[];
  asientos: AsientoDto[];
}

const MONEDA = 'NIO';
/** El día de Managua de un asiento, en SQL. */
const DIA = Prisma.sql`(a.creado_en AT TIME ZONE 'America/Managua')::date`;
const n = (v: bigint | number | null) => Number(v ?? 0);
const esDuplicado = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export const aAsientoDto = (a: AsientoConMovimientos): AsientoDto => ({
  id: a.id,
  tipo: a.tipo,
  pedido_id: a.pedidoId,
  repartidor_id: a.repartidorId,
  moneda: a.moneda,
  revierte_a: a.revierteA,
  motivo: a.motivo,
  creado_en: a.creadoEn.toISOString(),
  movimientos: [...a.movimientos].sort((x, y) => (x.id < y.id ? -1 : 1)).map((m) => ({ cuenta: m.cuenta, monto_centavos: m.montoCentavos })),
});

@Injectable()
export class GananciasService {
  private readonly logger = new Logger('Libro');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `pedido.entregado.v1`: la ganancia del envío. Una sola vez por pedido (origen único). */
  async anotarEntrega(evento: Sobre<PedidoEntregado>): Promise<void> {
    const { pedido_id: pedidoId, repartidor_id: repartidorId } = evento.payload;
    const pago = await this.prisma.pago.findFirst({ where: { pedidoId, concepto: 'PEDIDO', estado: 'APROBADO' } });
    if (!pago?.costoEnvioCentavos) {
      // No es un error que reintentar: un pedido cobrado antes de la Fase 21 no guardó su envío.
      this.logger.warn(`Pedido ${pedidoId} entregado sin un pago aprobado con costo de envío: no se anota en el libro`);
      return;
    }
    const movimientos = movimientosDeEntrega(pago.costoEnvioCentavos, this.config.comisionEnvioPct, repartidorId);
    const anotado = await this.anotar(this.prisma, { tipo: 'ENTREGA', origen: `ENTREGA:${pedidoId}`, pedidoId, repartidorId, moneda: pago.moneda }, movimientos);
    if (anotado) this.logger.log(`Entrega del pedido ${pedidoId}: ${pago.costoEnvioCentavos} de envío, ${movimientos[1]?.montoCentavos ?? 0} para el repartidor ${repartidorId}`);
  }

  /** La propina aprobada, dentro de la MISMA transacción que la aprueba. */
  async anotarPropina(tx: Tx, propina: Pago): Promise<void> {
    await this.anotar(
      tx,
      { tipo: 'PROPINA', origen: `PROPINA:${propina.id}`, pedidoId: propina.pedidoId, repartidorId: propina.repartidorId!, moneda: propina.moneda },
      movimientosDePropina(propina.montoCentavos, propina.repartidorId!),
    );
  }

  /** Compensa un asiento con otro igual y el signo al revés. El original no cambia. */
  async revertir(asientoId: string, motivo: string): Promise<AsientoDto> {
    const original = await this.prisma.asiento.findUnique({ where: { id: asientoId }, include: { movimientos: true, reversa: true } });
    if (!original) throw new NotFoundException(`No existe el asiento ${asientoId}`);
    if (original.revierteA) throw new ConflictException(`El asiento ${asientoId} es una reversa: no se revierte`);
    if (original.reversa) throw new ConflictException(`El asiento ${asientoId} ya se revirtió (${original.reversa.id})`);

    const id = randomUUID();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.asiento.create({
          data: { id, tipo: original.tipo, origen: `REVERSA:${original.id}`, pedidoId: original.pedidoId, repartidorId: original.repartidorId, moneda: original.moneda, revierteA: original.id, motivo },
        });
        await tx.movimiento.createMany({ data: movimientosDeReversa(original.movimientos).map((m) => ({ asientoId: id, ...m })) });
      });
    } catch (err) {
      // Dos reversas a la vez: gana una (revierte_a es único).
      if (esDuplicado(err)) throw new ConflictException(`El asiento ${asientoId} ya se revirtió`);
      throw err;
    }
    this.logger.log(`Reversa ${id} del asiento ${asientoId}: ${motivo}`);
    return aAsientoDto(await this.prisma.asiento.findUniqueOrThrow({ where: { id }, include: { movimientos: true } }));
  }

  async misGanancias(repartidorId: string, dias: number): Promise<MisGananciasDto> {
    const cuenta = CUENTA.repartidor(repartidorId);
    const hoy = diaEnManagua(new Date());
    const desde = diasAntes(hoy, dias - 1);

    const [[saldo], porDia, ultimos] = await Promise.all([
      this.prisma.$queryRaw<{ total: bigint | null }[]>`SELECT SUM(monto_centavos)::bigint AS total FROM movimientos WHERE cuenta = ${cuenta}`,
      this.prisma.$queryRaw<{ dia: string; total: bigint; entregas: bigint; propinas: bigint }[]>`
        SELECT to_char(${DIA}, 'YYYY-MM-DD') AS dia,
               SUM(m.monto_centavos)::bigint AS total,
               ${this.netos('ENTREGA')} AS entregas,
               ${this.netos('PROPINA')} AS propinas
          FROM movimientos m JOIN asientos a ON a.id = m.asiento_id
         WHERE m.cuenta = ${cuenta} AND ${DIA} >= ${desde}::date
         GROUP BY 1`,
      this.prisma.$queryRaw<{ asiento_id: string; tipo: 'ENTREGA' | 'PROPINA'; pedido_id: string; monto_centavos: number; revierte_a: string | null; creado_en: Date }[]>`
        SELECT a.id AS asiento_id, a.tipo::text AS tipo, a.pedido_id, m.monto_centavos, a.revierte_a, a.creado_en
          FROM movimientos m JOIN asientos a ON a.id = m.asiento_id
         WHERE m.cuenta = ${cuenta}
         ORDER BY a.creado_en DESC, m.id DESC
         LIMIT 50`,
    ]);

    const delDia = new Map(porDia.map((d) => [d.dia, d]));
    const lista = Array.from({ length: dias }, (_, i) => {
      const dia = diasAntes(hoy, i);
      const d = delDia.get(dia);
      return { dia, total_centavos: n(d?.total ?? 0), entregas: n(d?.entregas ?? 0), propinas: n(d?.propinas ?? 0) };
    });
    return {
      moneda: MONEDA,
      zona_horaria: ZONA_HORARIA,
      saldo_centavos: n(saldo?.total ?? 0),
      hoy_centavos: lista[0].total_centavos,
      por_dia: lista,
      movimientos: ultimos.map((m) => ({ ...m, monto_centavos: n(m.monto_centavos), creado_en: m.creado_en.toISOString() })),
    };
  }

  async reporte(desde: string, hasta: string): Promise<ReporteGananciasDto> {
    const enPeriodo = Prisma.sql`${DIA} BETWEEN ${desde}::date AND ${hasta}::date`;
    const [porCuenta, repartidores, ids] = await Promise.all([
      this.prisma.$queryRaw<{ cuenta: string; total: bigint }[]>`
        SELECT CASE WHEN m.cuenta LIKE 'REPARTIDOR:%' THEN 'REPARTIDOR' ELSE m.cuenta END AS cuenta, SUM(m.monto_centavos)::bigint AS total
          FROM movimientos m JOIN asientos a ON a.id = m.asiento_id
         WHERE ${enPeriodo}
         GROUP BY 1`,
      this.prisma.$queryRaw<{ repartidor_id: string; entregas: bigint; envios: bigint; propinas: bigint; total: bigint }[]>`
        SELECT a.repartidor_id::text AS repartidor_id,
               ${this.netos('ENTREGA')} AS entregas,
               COALESCE(SUM(m.monto_centavos) FILTER (WHERE a.tipo = 'ENTREGA'), 0)::bigint AS envios,
               COALESCE(SUM(m.monto_centavos) FILTER (WHERE a.tipo = 'PROPINA'), 0)::bigint AS propinas,
               SUM(m.monto_centavos)::bigint AS total
          FROM asientos a JOIN movimientos m ON m.asiento_id = a.id AND m.cuenta = 'REPARTIDOR:' || a.repartidor_id::text
         WHERE ${enPeriodo}
         GROUP BY a.repartidor_id
         ORDER BY total DESC, a.repartidor_id`,
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT a.id::text AS id FROM asientos a WHERE ${enPeriodo} ORDER BY a.creado_en DESC, a.id DESC LIMIT 100`,
    ]);

    const suma = (c: string) => n(porCuenta.find((p) => p.cuenta === c)?.total ?? 0);
    const asientos = ids.length
      ? await this.prisma.asiento.findMany({ where: { id: { in: ids.map((i) => i.id) } }, include: { movimientos: true } })
      : [];
    const orden = new Map(ids.map((i, k) => [i.id, k]));
    return {
      moneda: MONEDA,
      zona_horaria: ZONA_HORARIA,
      desde,
      hasta,
      cuadra: porCuenta.reduce((t, p) => t + n(p.total), 0) === 0,
      totales: {
        envios_centavos: -suma(CUENTA.ENVIOS),
        comisiones_centavos: suma(CUENTA.COMISIONES),
        propinas_centavos: -suma(CUENTA.PROPINAS),
        a_repartidores_centavos: suma('REPARTIDOR'),
      },
      repartidores: repartidores.map((r) => ({
        repartidor_id: r.repartidor_id,
        entregas: n(r.entregas),
        envios_centavos: n(r.envios),
        propinas_centavos: n(r.propinas),
        total_centavos: n(r.total),
      })),
      asientos: asientos.sort((x, y) => orden.get(x.id)! - orden.get(y.id)!).map(aAsientoDto),
    };
  }

  /** Cuántos asientos de ese tipo, restando sus reversas (una entrega revertida no cuenta). */
  private netos(tipo: 'ENTREGA' | 'PROPINA') {
    return Prisma.sql`(COUNT(*) FILTER (WHERE a.tipo = ${tipo}::"TipoAsiento" AND a.revierte_a IS NULL)
                     - COUNT(*) FILTER (WHERE a.tipo = ${tipo}::"TipoAsiento" AND a.revierte_a IS NOT NULL))::bigint`;
  }

  /** Anota un asiento con sus movimientos. Si el origen ya estaba anotado (evento repetido), no hace nada. */
  private async anotar(
    db: Tx | PrismaService,
    asiento: { tipo: 'ENTREGA' | 'PROPINA'; origen: string; pedidoId: string; repartidorId: string; moneda: string },
    movimientos: MovimientoNuevo[],
  ): Promise<boolean> {
    const id = randomUUID();
    const guardar = async (tx: Tx) => {
      await tx.asiento.create({ data: { id, ...asiento } });
      await tx.movimiento.createMany({ data: movimientos.map((m) => ({ asientoId: id, ...m })) });
    };
    if (db !== this.prisma) {
      // Dentro de una transacción ajena: un duplicado acá la abortaría, así que primero se pregunta.
      const tx = db as Tx;
      if (await tx.asiento.findUnique({ where: { origen: asiento.origen }, select: { id: true } })) return false;
      await guardar(tx);
      return true;
    }
    try {
      await this.prisma.$transaction(guardar);
      return true;
    } catch (err) {
      if (esDuplicado(err)) return false;
      throw err;
    }
  }
}
