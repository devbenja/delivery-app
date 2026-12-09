// La compensación de la saga en pagos (contracts/events/pagos.asyncapi.yaml): si el pedido se canceló,
// ningún pago aprobado suyo se queda con el dinero.
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Sobre } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { PASARELA, type Pasarela } from '../pasarela/pasarela';
import { PrismaService } from '../prisma/prisma.service';

export interface PedidoCancelado {
  pedido_id: string;
  motivo: string;
  cancelado_en: string;
}

/**
 * Analogía: la caja de un restaurante con la lista de mesas que se fueron sin comer. Si alguna de esas mesas
 * llegó a pagar (incluso si el pago se terminó de pasar un segundo después de que se fueran), se le devuelve.
 *
 * Se revisa en tres momentos, y los tres son idempotentes (mismo resultado aunque se repitan):
 *   1. cuando llega `pedido.cancelado.v1`;
 *   2. cuando termina un cobro (por si la cancelación llegó mientras se cobraba);
 *   3. cada `barridoMs`, por si alguno de los anteriores falló (p. ej. la pasarela no respondió).
 */
@Injectable()
export class ReembolsosService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReembolsosService.name);
  private timer?: NodeJS.Timeout;
  private enCurso?: Promise<unknown>;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    @Inject(PASARELA) private readonly pasarela: Pasarela,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.enCurso) return;
      this.enCurso = this.reembolsarPendientes()
        .catch((err: Error) => this.logger.warn(`Barrido de reembolsos: ${err.message}`))
        .finally(() => (this.enCurso = undefined));
    }, this.config.barridoMs);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.enCurso;
  }

  async estaCancelado(pedidoId: string): Promise<boolean> {
    return (await this.prisma.pedidoCancelado.count({ where: { pedidoId } })) > 0;
  }

  /** Paso 1: anota la cancelación (una sola vez) y reembolsa lo que haya aprobado. */
  async registrarCancelacion(evento: Sobre<PedidoCancelado>): Promise<void> {
    const p = evento.payload;
    await this.prisma.pedidoCancelado.createMany({
      data: [{ pedidoId: p.pedido_id, motivo: p.motivo, canceladoEn: new Date(p.cancelado_en) }],
      skipDuplicates: true,
    });
    await this.reembolsarSiCancelado(p.pedido_id);
  }

  /** Reembolsa los pagos APROBADO del pedido, si el pedido está cancelado. */
  async reembolsarSiCancelado(pedidoId: string): Promise<number> {
    if (!(await this.estaCancelado(pedidoId))) return 0;
    // Solo el cobro del pedido: una propina (Fase 20) es de un pedido ya entregado, que no se cancela.
    const aprobados = await this.prisma.pago.findMany({ where: { pedidoId, estado: 'APROBADO', concepto: 'PEDIDO' }, select: { id: true } });
    let devueltos = 0;
    for (const { id } of aprobados) {
      // La pasarela es idempotente por referencia: si dos revisiones llegan juntas, el dinero se devuelve una vez.
      await this.pasarela.reembolsar(id);
      const { count } = await this.prisma.pago.updateMany({
        where: { id, estado: 'APROBADO' },
        data: { estado: 'REEMBOLSADO', reembolsadoEn: new Date() },
      });
      if (count === 1) {
        devueltos++;
        this.logger.log(`Pago ${id} reembolsado: el pedido ${pedidoId} se canceló`);
      }
    }
    return devueltos;
  }

  /** Paso 3: los pagos aprobados de pedidos cancelados que, por algún motivo, quedaron sin reembolsar. */
  async reembolsarPendientes(): Promise<number> {
    const filas = await this.prisma.$queryRaw<{ pedido_id: string }[]>`
      SELECT DISTINCT p.pedido_id::text AS pedido_id
      FROM pagos p
      JOIN pedidos_cancelados c ON c.pedido_id = p.pedido_id
      WHERE p.estado = 'APROBADO'
      LIMIT 100`;
    let total = 0;
    for (const { pedido_id } of filas) total += await this.reembolsarSiCancelado(pedido_id);
    return total;
  }
}
