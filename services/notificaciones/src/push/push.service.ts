import { Injectable, Logger } from '@nestjs/common';
import type { TipoNotificacion } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AVISOS_DEL_ROL, type RolConCelular } from './tipos';

/** Como mucho tantos celulares por persona (contracts/api/notificaciones.openapi.yaml v0.2.0). */
export const MAX_CELULARES = 10;

export interface PreferenciaDto {
  tipo: TipoNotificacion;
  descripcion: string;
  activa: boolean;
}

/** Los celulares de cada persona y qué avisos quiere que suenen. */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Registra (o refresca) el celular. Si el token era de otro usuario, pasa a este: en un celular suena
   * solo la cuenta que tiene la sesión abierta. Al pasar de 10, se da de baja el que hace más que no se registra.
   */
  async registrar(usuarioId: string, rol: RolConCelular, token: string, plataforma: 'ios' | 'android') {
    const ahora = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.dispositivo.upsert({
        where: { token },
        create: { token, usuarioId, rol, plataforma, creadoEn: ahora, vistoEn: ahora },
        update: { usuarioId, rol, plataforma, vistoEn: ahora },
      });
      const sobrantes = await tx.dispositivo.findMany({
        where: { usuarioId },
        orderBy: { vistoEn: 'desc' },
        skip: MAX_CELULARES,
        select: { token: true },
      });
      if (sobrantes.length) await tx.dispositivo.deleteMany({ where: { token: { in: sobrantes.map((s) => s.token) } } });
    });
  }

  /** Solo el dueño puede darlo de baja; el de otro (o uno que no existe) no cambia nada. */
  async darDeBaja(usuarioId: string, token: string) {
    await this.prisma.dispositivo.deleteMany({ where: { token, usuarioId } });
  }

  async preferencias(usuarioId: string, rol: RolConCelular): Promise<PreferenciaDto[]> {
    const guardadas = await this.prisma.preferencia.findMany({ where: { usuarioId } });
    const activa = new Map(guardadas.map((p) => [p.tipo, p.activa]));
    return AVISOS_DEL_ROL[rol].map(({ tipo, descripcion }) => ({ tipo, descripcion, activa: activa.get(tipo) ?? true }));
  }

  async cambiar(usuarioId: string, rol: RolConCelular, cambios: Partial<Record<TipoNotificacion, boolean>>): Promise<PreferenciaDto[]> {
    await this.prisma.$transaction(
      Object.entries(cambios).map(([tipo, activa]) =>
        this.prisma.preferencia.upsert({
          where: { usuarioId_tipo: { usuarioId, tipo: tipo as TipoNotificacion } },
          create: { usuarioId, tipo: tipo as TipoNotificacion, activa: activa as boolean },
          update: { activa: activa as boolean },
        }),
      ),
    );
    return this.preferencias(usuarioId, rol);
  }
}
