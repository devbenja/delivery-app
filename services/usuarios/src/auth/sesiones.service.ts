// Sesiones con refresh token (contracts/api/usuarios.openapi.yaml v0.3.0, "Sesiones").
//
// Es como la pulsera de un hotel: la de acceso (JWT) dura 15 minutos y para seguir adentro se cambia en
// recepción mostrando el comprobante (refresh token). Cada cambio entrega un comprobante nuevo y el anterior
// queda gastado. Si alguien muestra un comprobante gastado, hay una copia dando vueltas: se anula la estadía.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';
import type { Usuario } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Resultado de intentar renovar: el usuario y el refresh token nuevo, o por qué no se pudo. */
export type Renovacion = { ok: true; usuario: Usuario; refreshToken: string } | { ok: false; reutilizado: boolean };

/** 32 bytes aleatorios en base64url: 43 caracteres, 256 bits imposibles de adivinar. */
const nuevoToken = () => randomBytes(32).toString('base64url');

/**
 * El hash que se guarda. SHA-256 alcanza (no hace falta Argon2id como en las contraseñas): el token es aleatorio
 * de 256 bits, no hay diccionario con el que probar. Y como es determinístico, se puede buscar por él.
 */
export const hashDeToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class SesionesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get validezSegundos(): number {
    return this.config.refreshTtlSeconds;
  }

  private venceEn(ahora = new Date()) {
    return new Date(ahora.getTime() + this.config.refreshTtlSeconds * 1000);
  }

  /** Login: abre una sesión nueva (un dispositivo) con su primer refresh token. */
  async abrir(usuarioId: string): Promise<string> {
    const token = nuevoToken();
    await this.prisma.sesion.create({
      data: {
        id: randomUUID(),
        usuarioId,
        tokens: { create: { id: randomUUID(), hash: hashDeToken(token), venceEn: this.venceEn() } },
      },
    });
    return token;
  }

  /**
   * Rotación: gasta el refresh token y entrega el siguiente de la misma sesión.
   * Todo en una transacción. Gastarlo es un UPDATE condicional (`usado_en IS NULL`): si llegan dos a la vez con el
   * mismo token, Postgres hace esperar al segundo y, cuando el primero confirma, el segundo ya no lo encuentra sin usar.
   */
  async renovar(token: string): Promise<Renovacion> {
    const hash = hashDeToken(token);
    return this.prisma.$transaction(async (tx) => {
      const ahora = new Date();
      const gastado = await tx.refreshToken.updateMany({
        where: { hash, usadoEn: null, venceEn: { gt: ahora }, sesion: { revocadaEn: null } },
        data: { usadoEn: ahora },
      });

      const registro = await tx.refreshToken.findUnique({ where: { hash }, include: { sesion: { include: { usuario: true } } } });
      if (gastado.count === 1 && registro) {
        const siguiente = nuevoToken();
        await tx.refreshToken.create({ data: { id: randomUUID(), sesionId: registro.sesionId, hash: hashDeToken(siguiente), venceEn: this.venceEn(ahora) } });
        return { ok: true, usuario: registro.sesion.usuario, refreshToken: siguiente };
      }

      // Un token ya gastado de una sesión que seguía abierta: alguien tiene una copia. No se sabe quién es el
      // legítimo, así que se cierra la sesión entera (y se responde 401 a los dos).
      if (registro?.usadoEn && !registro.sesion.revocadaEn) {
        await tx.sesion.update({ where: { id: registro.sesionId }, data: { revocadaEn: ahora, motivoRevocacion: 'REUTILIZACION' } });
        return { ok: false, reutilizado: true };
      }
      return { ok: false, reutilizado: false };
    });
  }

  /** Logout: cierra la sesión a la que pertenece el token (aunque sea uno viejo de esa sesión). Idempotente. */
  async cerrar(token: string): Promise<void> {
    const registro = await this.prisma.refreshToken.findUnique({ where: { hash: hashDeToken(token) }, select: { sesionId: true } });
    if (!registro) return;
    await this.prisma.sesion.updateMany({
      where: { id: registro.sesionId, revocadaEn: null },
      data: { revocadaEn: new Date(), motivoRevocacion: 'LOGOUT' },
    });
  }

  /** "Cerrar todas": revoca las sesiones abiertas del usuario. Las ya cerradas conservan su motivo. */
  async cerrarTodas(usuarioId: string): Promise<void> {
    await this.prisma.sesion.updateMany({
      where: { usuarioId, revocadaEn: null },
      data: { revocadaEn: new Date(), motivoRevocacion: 'CERRAR_TODAS' },
    });
  }
}
