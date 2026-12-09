// El registro de claves de idempotencia: el "guardarropa" de los intentos de pago.
// Cada Idempotency-Key es un ticket: la primera vez se procesa y se guarda la respuesta;
// las siguientes se devuelve lo guardado, sin volver a cobrar.
import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';

/** Lo que hay que hacer con una solicitud según el estado de su clave. */
export type Reclamo =
  /** Clave nueva (o reserva vencida sin pago): procesar desde cero. */
  | { tipo: 'nueva' }
  /** Un intento anterior con esta clave ya creó el pago pero no terminó: retomarlo (mismo pago). */
  | { tipo: 'retomar'; pagoId: string }
  /** Ya terminó: devolver la respuesta guardada tal cual. */
  | { tipo: 'repetir'; codigo: number; respuesta: unknown };

/** La misma clave todavía se está procesando en otra solicitud: el cliente debe esperar y reintentar. */
export class ClaveEnProceso extends ConflictException {
  constructor() {
    super('Esta Idempotency-Key todavía se está procesando. Reintenta en un momento.');
  }
}

const esClaveDuplicada = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class IdempotenciaService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(IdempotenciaService.name);
  private limpieza?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** SHA-256 del cuerpo con las claves en orden fijo: dos cuerpos iguales dan la misma huella. */
  static huella(cuerpo: { pedido_id: string; token_tarjeta: string }): string {
    return createHash('sha256').update(JSON.stringify([cuerpo.pedido_id, cuerpo.token_tarjeta])).digest('hex');
  }

  /** (Fase 20) La huella de una propina: dice que es una propina e incluye el monto (otro monto = otra solicitud). */
  static huellaPropina(cuerpo: { pedido_id: string; monto_centavos: number; token_tarjeta: string }): string {
    return createHash('sha256').update(JSON.stringify(['PROPINA', cuerpo.pedido_id, cuerpo.monto_centavos, cuerpo.token_tarjeta])).digest('hex');
  }

  /**
   * Toma la clave para procesarla, o dice qué hacer si ya existe.
   * La atomicidad la da Postgres: la clave primaria (cliente, clave) impide que dos solicitudes la creen a la vez.
   */
  async reclamar(clienteId: string, clave: string, huella: string, intentos = 2): Promise<Reclamo> {
    const ahora = Date.now();
    try {
      await this.prisma.claveIdempotencia.create({
        data: {
          clienteId,
          clave,
          huella,
          estado: 'EN_PROCESO',
          bloqueadaHasta: new Date(ahora + this.config.claveBloqueoMs),
          expiraEn: new Date(ahora + this.config.claveVidaMs),
        },
      });
      return { tipo: 'nueva' };
    } catch (e) {
      if (!esClaveDuplicada(e)) throw e;
    }

    const existente = await this.prisma.claveIdempotencia.findUnique({ where: { clienteId_clave: { clienteId, clave } } });
    // Vencida (más de 24 h) o borrada justo ahora: se olvida y se vuelve a intentar como nueva.
    if (!existente || existente.expiraEn.getTime() <= ahora) {
      if (intentos <= 0) throw new ClaveEnProceso();
      await this.prisma.claveIdempotencia.deleteMany({ where: { clienteId, clave, expiraEn: { lte: new Date(ahora) } } });
      return this.reclamar(clienteId, clave, huella, intentos - 1);
    }

    if (existente.huella !== huella) {
      throw new UnprocessableEntityException('Esta Idempotency-Key ya se usó con otra solicitud. Genera una clave nueva para un intento nuevo.');
    }
    if (existente.estado === 'COMPLETADA') {
      return { tipo: 'repetir', codigo: existente.codigoHttp!, respuesta: existente.respuesta };
    }

    // EN_PROCESO: solo se puede tomar si venció la reserva (el que la tenía se cayó o la soltó tras un error).
    const tomada = await this.prisma.claveIdempotencia.updateMany({
      where: { clienteId, clave, estado: 'EN_PROCESO', bloqueadaHasta: { lte: new Date(ahora) } },
      data: { bloqueadaHasta: new Date(ahora + this.config.claveBloqueoMs) },
    });
    if (tomada.count === 0) throw new ClaveEnProceso();
    return existente.pagoId ? { tipo: 'retomar', pagoId: existente.pagoId } : { tipo: 'nueva' };
  }

  /** Anota qué pago creó esta clave (dentro de la misma transacción que crea el pago). */
  vincularPago(tx: Prisma.TransactionClient, clienteId: string, clave: string, pagoId: string) {
    return tx.claveIdempotencia.update({ where: { clienteId_clave: { clienteId, clave } }, data: { pagoId } });
  }

  /** Guarda la respuesta final: desde ahora, la misma clave devuelve esto. */
  async completar(clienteId: string, clave: string, codigo: number, respuesta: object) {
    await this.prisma.claveIdempotencia.update({
      where: { clienteId_clave: { clienteId, clave } },
      data: { estado: 'COMPLETADA', codigoHttp: codigo, respuesta: respuesta as Prisma.InputJsonValue },
    });
  }

  /** Falló algo con un pago ya creado (la pasarela no respondió): se suelta la reserva para que el reintento lo retome. */
  async soltar(clienteId: string, clave: string) {
    await this.prisma.claveIdempotencia.updateMany({ where: { clienteId, clave, estado: 'EN_PROCESO' }, data: { bloqueadaHasta: new Date() } });
  }

  /** Falló antes de crear el pago (pedido ajeno, pedidos caído...): no pasó nada, se borra la clave. */
  async olvidar(clienteId: string, clave: string) {
    await this.prisma.claveIdempotencia.deleteMany({ where: { clienteId, clave, estado: 'EN_PROCESO', pagoId: null } });
  }

  /** Borra las claves de más de 24 h: ya cumplieron su función y la tabla no crece para siempre. */
  async limpiarVencidas(): Promise<number> {
    const { count } = await this.prisma.claveIdempotencia.deleteMany({ where: { expiraEn: { lte: new Date() } } });
    return count;
  }

  onModuleInit() {
    this.limpieza = setInterval(() => {
      this.limpiarVencidas()
        .then((n) => n > 0 && this.logger.log(`Se borraron ${n} claves de idempotencia vencidas`))
        .catch((err: Error) => this.logger.warn(`No se pudieron limpiar las claves vencidas: ${err.message}`));
    }, 60 * 60 * 1000);
    this.limpieza.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.limpieza);
  }
}
