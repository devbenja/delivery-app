// Fase 22 (docs/adr/018-cupones.md): cupones con límites de uso que no se pueden burlar.
//
// La condición de carrera: dos clientes leen "queda 1 uso", los dos canjean, y el cupón termina con 2 usos de 1.
// La solución es una sola caja con turno: el canje bloquea la fila del cupón (SELECT … FOR UPDATE) dentro de la
// transacción que crea el pedido. El segundo cliente espera en la fila hasta que el primero termine, y cuando le
// toca, ya ve los usos actualizados. Si aun así el código se equivocara, el CHECK usos <= limite_usos de la base
// rechaza la transacción entera.
import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { NoProcesable } from '@delivery/shared';
import type { Cupon, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { aCuponDto, CrearCuponDto, CuponAplicableDto, CuponDto, ValidarCuponDto } from './cupones.types';
import { calcularDescuento, motivoInvalido, normalizarCodigo } from './reglas';

type Tx = Prisma.TransactionClient;
const MAX_LISTA = 200;

export interface Canje {
  cupon: Cupon;
  descuentoCentavos: number;
}

@Injectable()
export class CuponesService {
  private readonly logger = new Logger(CuponesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** El cupón ya validado por el controlador; `comercioId` null = de la plataforma. */
  async crear(dto: CrearCuponDto, comercioId: string | null, creadoPor: string): Promise<CuponDto> {
    try {
      const c = await this.prisma.cupon.create({
        data: {
          id: randomUUID(),
          codigo: normalizarCodigo(dto.codigo),
          descripcion: dto.descripcion.trim(),
          comercioId,
          tipo: dto.tipo,
          valor: dto.valor,
          topeCentavos: dto.tope_centavos ?? null,
          minimoCompraCentavos: dto.minimo_compra_centavos ?? 0,
          vigenteDesde: dto.vigente_desde ? new Date(dto.vigente_desde) : new Date(),
          vigenteHasta: new Date(dto.vigente_hasta),
          limiteUsos: dto.limite_usos,
          limitePorCliente: dto.limite_por_cliente ?? 1,
          creadoPor,
        },
      });
      this.logger.log(`Cupón ${c.codigo} creado (${comercioId ? `comercio ${comercioId}` : 'plataforma'})`);
      return aCuponDto(c);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException(`Ya existe un cupón con el código ${normalizarCodigo(dto.codigo)}`);
      throw e;
    }
  }

  /** Los del comercio (o todos, con null), del más nuevo al más viejo. */
  async listar(comercioId: string | null): Promise<CuponDto[]> {
    const cupones = await this.prisma.cupon.findMany({
      where: comercioId ? { comercioId } : {},
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: MAX_LISTA,
    });
    return cupones.map(aCuponDto);
  }

  /** Desactiva (idempotente). `dueño` null = ADMIN (cualquiera); si no, solo los de ese comercio. */
  async desactivar(id: string, dueño: string | null): Promise<CuponDto | null> {
    const c = await this.prisma.cupon.findUnique({ where: { id } });
    if (!c || (dueño !== null && c.comercioId !== dueño)) return null;
    if (!c.activo) return aCuponDto(c);
    this.logger.log(`Cupón ${c.codigo} desactivado`);
    return aCuponDto(await this.prisma.cupon.update({ where: { id }, data: { activo: false } }));
  }

  /** La vista previa del carrito: las mismas reglas, sin bloquear ni reservar nada. */
  async validar(dto: ValidarCuponDto, clienteId: string): Promise<CuponAplicableDto> {
    const codigo = normalizarCodigo(dto.codigo);
    const c = await this.prisma.cupon.findUnique({ where: { codigo } });
    const usosDelCliente = c ? await this.usosDelCliente(this.prisma, c.id, clienteId) : 0;
    const motivo = motivoInvalido(codigo, c, { comercioId: dto.comercio_id, subtotalCentavos: dto.subtotal_centavos, ahora: new Date(), usosDelCliente });
    if (motivo) throw new NoProcesable('Cupón inválido', motivo);
    return { codigo: c!.codigo, descripcion: c!.descripcion, descuento_centavos: calcularDescuento(c!, dto.subtotal_centavos) };
  }

  /**
   * Paso 1 del canje, dentro de la transacción del pedido: bloquea la fila del cupón y revisa las reglas con los
   * usos ya actualizados. Si no sirve → 422 y la transacción entera (el pedido incluido) se deshace.
   * El candado dura hasta el fin de la transacción: nadie más canjea este cupón en el medio.
   */
  async reservar(
    tx: Tx,
    x: { codigo: string; clienteId: string; comercioId: string; subtotalCentavos: number; maximoCentavos: number },
  ): Promise<Canje> {
    const codigo = normalizarCodigo(x.codigo);
    // La fila con candado: si otro pedido la tiene, esta línea espera a que termine (commit o rollback).
    const [fila] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM cupones WHERE codigo = ${codigo} FOR UPDATE`;
    const c = fila ? await tx.cupon.findUniqueOrThrow({ where: { id: fila.id } }) : null;
    const usosDelCliente = c ? await this.usosDelCliente(tx, c.id, x.clienteId) : 0;
    const motivo = motivoInvalido(codigo, c, { comercioId: x.comercioId, subtotalCentavos: x.subtotalCentavos, ahora: new Date(), usosDelCliente });
    if (motivo) throw new NoProcesable('Cupón inválido', motivo);
    return { cupon: c!, descuentoCentavos: calcularDescuento(c!, x.subtotalCentavos, x.maximoCentavos) };
  }

  /** Paso 2 del canje (ya existe el pedido): anota el canje y suma el uso, todavía con el candado puesto. */
  async anotar(tx: Tx, canje: Canje, pedidoId: string, clienteId: string): Promise<void> {
    await tx.canjeCupon.create({
      data: { id: randomUUID(), cuponId: canje.cupon.id, pedidoId, clienteId, descuentoCentavos: canje.descuentoCentavos },
    });
    await tx.cupon.update({ where: { id: canje.cupon.id }, data: { usos: { increment: 1 } } });
    this.logger.log(`Pedido ${pedidoId}: cupón ${canje.cupon.codigo} canjeado (${canje.cupon.usos + 1}/${canje.cupon.limiteUsos})`);
  }

  /**
   * El pedido se canceló (misma transacción que la cancelación): el uso vuelve al cupón. El canje no se borra,
   * se marca devuelto; el UPDATE condicional hace que se devuelva una sola vez.
   */
  async devolver(tx: Tx, pedidoId: string): Promise<void> {
    const { count } = await tx.canjeCupon.updateMany({ where: { pedidoId, devueltoEn: null }, data: { devueltoEn: new Date() } });
    if (count === 0) return;
    const canje = await tx.canjeCupon.findUniqueOrThrow({ where: { pedidoId }, include: { cupon: true } });
    await tx.cupon.update({ where: { id: canje.cuponId }, data: { usos: { decrement: 1 } } });
    this.logger.log(`Pedido ${pedidoId} cancelado: el uso del cupón ${canje.cupon.codigo} vuelve`);
  }

  private usosDelCliente(db: Tx | PrismaService, cuponId: string, clienteId: string) {
    return db.canjeCupon.count({ where: { cuponId, clienteId, devueltoEn: null } });
  }
}
