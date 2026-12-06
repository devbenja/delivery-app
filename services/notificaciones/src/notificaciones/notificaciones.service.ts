import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PedidoConfirmadoEvento } from './eventos';

function formatearMonto(centavos: number, moneda: string): string {
  try {
    return new Intl.NumberFormat('es-NI', { style: 'currency', currency: moneda }).format(centavos / 100);
  } catch {
    // Código de moneda que Intl no conoce: mejor un formato simple que fallar el aviso.
    return `${moneda} ${(centavos / 100).toFixed(2)}`;
  }
}

const productos = (n: number) => `${n} ${n === 1 ? 'producto' : 'productos'}`;

@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Avisa al cliente y al comercio. Los dos avisos se guardan en una sola sentencia:
   * o se guardan los dos o ninguno. Si el evento ya se procesó (mismo event_id), no hace nada.
   * Devuelve cuántos avisos nuevos guardó (0 = evento repetido).
   */
  async avisarPedidoConfirmado(evento: PedidoConfirmadoEvento): Promise<number> {
    const { payload: p } = evento;
    const resumen = `${productos(p.items.reduce((suma, i) => suma + i.cantidad, 0))} por ${formatearMonto(p.total_centavos, p.moneda)}`;

    const avisos = [
      {
        destinatarioTipo: 'CLIENTE' as const,
        destinatarioId: p.cliente_id,
        tipo: 'PEDIDO_RECIBIDO' as const,
        titulo: 'Recibimos tu pedido',
        mensaje: `Tu pedido de ${resumen} ya está en manos del comercio.`,
      },
      {
        destinatarioTipo: 'COMERCIO' as const,
        destinatarioId: p.comercio_id,
        tipo: 'PEDIDO_NUEVO' as const,
        titulo: 'Tienes un pedido nuevo',
        mensaje: `${resumen}. Entrega en ${p.direccion_entrega.calle}.`,
      },
    ];

    // ON CONFLICT DO NOTHING sobre (event_id, destinatario_id): la deduplicación la garantiza la base.
    const { count } = await this.prisma.notificacion.createMany({
      data: avisos.map((a) => ({ id: randomUUID(), eventId: evento.event_id, traceId: evento.trace_id, pedidoId: p.pedido_id, ...a })),
      skipDuplicates: true,
    });

    if (count === 0) {
      this.logger.log(`Evento ${evento.event_id} repetido: ya se había avisado, se descarta`);
      return 0;
    }
    // Envío simulado: cuando existan las apps, aquí se manda el email o el push.
    for (const a of avisos) {
      this.logger.log(`📨 [simulado] ${a.destinatarioTipo} ${a.destinatarioId}: ${a.titulo} — ${a.mensaje} (trace ${evento.trace_id})`);
    }
    return count;
  }
}
