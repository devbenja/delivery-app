import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { TipoNotificacion } from '../generated/prisma/client';

export interface NotificacionDto {
  id: string;
  tipo: TipoNotificacion;
  titulo: string;
  mensaje: string;
  pedido_id: string;
  creado_en: string;
  leida_en: string | null;
}

export interface ListaNotificacionesDto {
  notificaciones: NotificacionDto[];
  no_leidas: number;
}

/** La "bandeja" de cada persona: leer sus avisos y marcarlos como leídos (contracts/api/notificaciones.openapi.yaml). */
@Injectable()
export class BandejaService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(destinatarioId: string, estado: 'no_leidas' | 'todas', limite: number): Promise<ListaNotificacionesDto> {
    const soloNoLeidas = estado === 'no_leidas' ? { leidaEn: null } : {};
    const [filas, noLeidas] = await Promise.all([
      this.prisma.notificacion.findMany({
        where: { destinatarioId, ...soloNoLeidas },
        orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
        take: limite,
      }),
      this.prisma.notificacion.count({ where: { destinatarioId, leidaEn: null } }),
    ]);
    return {
      notificaciones: filas.map((n) => ({
        id: n.id,
        tipo: n.tipo,
        titulo: n.titulo,
        mensaje: n.mensaje,
        pedido_id: n.pedidoId,
        creado_en: n.creadoEn.toISOString(),
        leida_en: n.leidaEn?.toISOString() ?? null,
      })),
      no_leidas: noLeidas,
    };
  }

  /** Devuelve false si el aviso no existe o es de otra persona. Repetirlo no cambia la primera fecha. */
  async marcarLeida(destinatarioId: string, id: string): Promise<boolean> {
    const existe = await this.prisma.notificacion.findFirst({ where: { id, destinatarioId }, select: { id: true } });
    if (!existe) return false;
    // Solo se fija la fecha si todavía no estaba leído: así la operación es idempotente.
    await this.prisma.notificacion.updateMany({ where: { id, destinatarioId, leidaEn: null }, data: { leidaEn: new Date() } });
    return true;
  }
}
