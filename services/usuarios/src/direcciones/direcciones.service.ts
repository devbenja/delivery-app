import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { NoAutenticado } from '@delivery/shared';
import type { Direccion, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type DireccionRequest = { nombre: string; calle: string; referencia?: string; lat: number; lng: number };
export type DireccionDto = { id: string; nombre: string; calle: string; referencia: string | null; lat: number; lng: number; predeterminada: boolean };

const MAXIMO = 10;
const ES_UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const aDto = ({ id, nombre, calle, referencia, lat, lng, predeterminada }: Direccion): DireccionDto => ({ id, nombre, calle, referencia, lat, lng, predeterminada });
const aDatos = (d: DireccionRequest) => ({ nombre: d.nombre.trim(), calle: d.calle.trim(), referencia: d.referencia?.trim() || null, lat: d.lat, lng: d.lng });
const noEncontrada = () => new NotFoundException('No encontramos esa dirección entre las tuyas');

/**
 * La libreta de direcciones del cliente (docs/adr/020-direcciones-del-cliente.md). Los pedidos no la miran: se
 * llevan una copia de la dirección, así que aquí se puede corregir o borrar sin tocar ninguno.
 */
@Injectable()
export class DireccionesService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(usuarioId: string): Promise<DireccionDto[]> {
    const filas = await this.prisma.direccion.findMany({ where: { usuarioId }, orderBy: [{ predeterminada: 'desc' }, { creadaEn: 'desc' }, { id: 'asc' }] });
    return filas.map(aDto);
  }

  guardar(usuarioId: string, dto: DireccionRequest): Promise<DireccionDto> {
    return this.deAUno(usuarioId, async (tx) => {
      if ((await tx.direccion.count({ where: { usuarioId } })) >= MAXIMO) {
        throw new ConflictException(`Ya tienes ${MAXIMO} direcciones guardadas: borra una para agregar otra`);
      }
      await this.desmarcar(tx, usuarioId);
      return aDto(await tx.direccion.create({ data: { id: randomUUID(), usuarioId, ...aDatos(dto), predeterminada: true } }));
    });
  }

  async cambiar(usuarioId: string, id: string, dto: DireccionRequest): Promise<DireccionDto> {
    this.exigirUuid(id);
    const [fila] = await this.prisma.direccion.updateManyAndReturn({ where: { id, usuarioId }, data: aDatos(dto) });
    if (!fila) throw noEncontrada();
    return aDto(fila);
  }

  async borrar(usuarioId: string, id: string): Promise<void> {
    this.exigirUuid(id);
    await this.deAUno(usuarioId, async (tx) => {
      const direccion = await tx.direccion.findFirst({ where: { id, usuarioId } });
      if (!direccion) throw noEncontrada();
      await tx.direccion.delete({ where: { id } });
      if (!direccion.predeterminada) return;
      const heredera = await tx.direccion.findFirst({ where: { usuarioId }, orderBy: [{ creadaEn: 'desc' }, { id: 'asc' }] });
      if (heredera) await tx.direccion.update({ where: { id: heredera.id }, data: { predeterminada: true } });
    });
  }

  async elegir(usuarioId: string, id: string): Promise<void> {
    this.exigirUuid(id);
    await this.deAUno(usuarioId, async (tx) => {
      if (!(await tx.direccion.findFirst({ where: { id, usuarioId } }))) throw noEncontrada();
      await this.desmarcar(tx, usuarioId);
      await tx.direccion.update({ where: { id }, data: { predeterminada: true } });
    });
  }

  /**
   * Bloquea la fila del usuario mientras dura la transacción: dos teléfonos de la misma cuenta pasan de a uno.
   * Sin esto, dos guardados simultáneos contarían 9 y entrarían los dos.
   */
  private deAUno<T>(usuarioId: string, paso: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<unknown[]>`SELECT id FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE`;
      // Token válido pero la cuenta ya no existe: igual que en GET /usuarios/me.
      if (filas.length === 0) throw new NoAutenticado('Token inválido o vencido', 'Bearer error="invalid_token"');
      return paso(tx);
    });
  }

  private desmarcar(tx: Prisma.TransactionClient, usuarioId: string) {
    return tx.direccion.updateMany({ where: { usuarioId, predeterminada: true }, data: { predeterminada: false } });
  }

  private exigirUuid(id: string) {
    if (!ES_UUID.test(id)) throw noEncontrada();
  }
}
