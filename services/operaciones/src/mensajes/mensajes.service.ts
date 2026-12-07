import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { trazaActual } from '@delivery/shared';
import { codificarCursor, type Marcapaginas } from '../cursor';
import type { AccionAuditada, EstadoMensaje, MensajeFallido, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PublicadorReprocesos } from './publicador-reprocesos';

export interface FiltrosMensajes {
  estado: EstadoMensaje;
  cola?: string;
  limite: number;
  cursor?: Marcapaginas;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function aResumen(m: MensajeFallido) {
  return { id: m.id, cola_origen: m.colaOrigen, event_type: m.eventType, motivo: m.motivo, error: m.error, fallo_en: m.falloEn.toISOString(), estado: m.estado };
}

export function aMensajeDto(m: MensajeFallido) {
  return {
    ...aResumen(m),
    event_id: m.eventId,
    intentos: m.intentos,
    // Como texto: si no era UTF-8 válido, los bytes raros se ven como "�" (el original queda intacto en la base).
    contenido: Buffer.from(m.contenido).toString('utf8'),
    recibido_en: m.recibidoEn.toISOString(),
    resuelto_en: iso(m.resueltoEn),
    resuelto_por: m.resueltoPor,
  };
}

/** No se pudo publicar el mensaje: la transacción se deshace y no cambia nada. */
class PublicacionFallida extends Error {}

@Injectable()
export class MensajesService {
  private readonly logger = new Logger(MensajesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly publicador: PublicadorReprocesos,
  ) {}

  async listar(f: FiltrosMensajes) {
    const condiciones: Prisma.MensajeFallidoWhereInput[] = [{ estado: f.estado }];
    if (f.cola) condiciones.push({ colaOrigen: f.cola });
    if (f.cursor) {
      const { creadoEn, id } = f.cursor;
      condiciones.push({ OR: [{ recibidoEn: { lt: creadoEn } }, { recibidoEn: creadoEn, id: { lt: id } }] });
    }
    const [filas, pendientes] = await Promise.all([
      this.prisma.mensajeFallido.findMany({ where: { AND: condiciones }, orderBy: [{ recibidoEn: 'desc' }, { id: 'desc' }], take: f.limite + 1 }),
      this.prisma.mensajeFallido.groupBy({ by: ['colaOrigen'], where: { estado: 'PENDIENTE' }, _count: { _all: true } }),
    ]);
    const pagina = filas.slice(0, f.limite);
    const ultimo = pagina[pagina.length - 1];
    return {
      mensajes: pagina.map(aResumen),
      siguiente_cursor: filas.length > f.limite && ultimo ? codificarCursor({ creadoEn: ultimo.recibidoEn, id: ultimo.id }) : null,
      pendientes_por_cola: Object.fromEntries(pendientes.map((g) => [g.colaOrigen, g._count._all])),
    };
  }

  async obtener(id: string) {
    const m = await this.prisma.mensajeFallido.findUnique({ where: { id } });
    if (!m) throw new NotFoundException(`No existe el mensaje fallido ${id}`);
    return aMensajeDto(m);
  }

  reprocesar(id: string, actorId: string, nota: string | null) {
    return this.resolver(id, actorId, nota, 'REPROCESADO', 'MENSAJE_REPROCESADO');
  }

  descartar(id: string, actorId: string, nota: string) {
    return this.resolver(id, actorId, nota, 'DESCARTADO', 'MENSAJE_DESCARTADO');
  }

  /**
   * Cambia el estado y anota la auditoría en una sola transacción. El UPDATE es condicional (`estado = PENDIENTE`):
   * si dos administradores tocan el botón a la vez, Postgres hace esperar al segundo y, cuando el primero
   * confirma, el segundo ya no lo encuentra pendiente (409).
   * Al reprocesar, se publica ANTES de confirmar: si RabbitMQ no lo acepta, se deshace todo (503).
   */
  private async resolver(id: string, actorId: string, nota: string | null, estado: EstadoMensaje, accion: AccionAuditada) {
    try {
      const m = await this.prisma.$transaction(async (tx) => {
        const ahora = new Date();
        const { count } = await tx.mensajeFallido.updateMany({ where: { id, estado: 'PENDIENTE' }, data: { estado, resueltoEn: ahora, resueltoPor: actorId } });
        const actual = await tx.mensajeFallido.findUnique({ where: { id } });
        if (!actual) throw new NotFoundException(`No existe el mensaje fallido ${id}`);
        if (count === 0) throw new ConflictException(`El mensaje ${id} ya está ${actual.estado}`);

        await tx.auditoria.create({
          data: { id: randomUUID(), actorId, accion, objetivo: `mensaje-fallido:${id}`, nota, traceId: trazaActual()?.trace_id ?? null },
        });
        if (estado === 'REPROCESADO') {
          try {
            await this.publicador.publicar(actual, actorId);
          } catch (err) {
            throw new PublicacionFallida((err as Error).message);
          }
        }
        return actual;
      });
      this.logger.log(`Mensaje fallido ${id} de ${m.colaOrigen}: ${estado} por ${actorId}`);
      return aMensajeDto(m);
    } catch (err) {
      if (err instanceof PublicacionFallida) {
        this.logger.error(`No se pudo reprocesar ${id}: ${err.message}`);
        throw new ServiceUnavailableException('RabbitMQ no aceptó el mensaje. No cambió nada: vuelve a intentarlo en un momento.');
      }
      throw err;
    }
  }
}
