import { randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DemasiadosIntentos, NoProcesable } from '@delivery/shared';
import { MenuCache } from '../cache/menu-cache';
import { APP_CONFIG, AppConfig } from '../config';
import type { Foto as FilaFoto } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClienteS3 } from './s3';

/** Cuánto sirve el pase para subir (las URLs prefirmadas). */
export const SEGUNDOS_PARA_SUBIR = 5 * 60;
/** Cuánto hay para confirmar la subida: el pase más un margen para la subida en sí. */
export const MS_PARA_CONFIRMAR = 10 * 60_000;
export const MAX_SUBIDAS_PENDIENTES = 10;
/** Las URLs de las fotos no cambian nunca (cada subida tiene su carpeta): se pueden guardar en caché un año. */
export const CACHE_CONTROL_FOTOS = 'public, max-age=31536000, immutable';

export type TipoFoto = 'image/webp' | 'image/jpeg';
const EXTENSION: Record<TipoFoto, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

/** De quién es la foto: un producto (de un comercio) o el comercio mismo. */
export type Objetivo = { tipo: 'producto'; comercioId: string; productoId: string } | { tipo: 'comercio'; comercioId: string };

export interface FotoDto {
  url: string;
  miniatura_url: string;
}

export interface Destino {
  url: string;
  cabeceras: Record<string, string>;
}

export interface SubidaDto {
  subida_id: string;
  vence_en: string;
  confirmar_antes_de: string;
  grande: Destino;
  miniatura: Destino;
}

/** ¿Empieza como un archivo de ese formato? (la "firma" de los primeros bytes; el content-type es solo una etiqueta). */
function pareceDeTipo(inicio: Buffer, tipo: TipoFoto): boolean {
  if (tipo === 'image/jpeg') return inicio.length >= 3 && inicio[0] === 0xff && inicio[1] === 0xd8 && inicio[2] === 0xff;
  return inicio.length >= 12 && inicio.toString('latin1', 0, 4) === 'RIFF' && inicio.toString('latin1', 8, 12) === 'WEBP';
}

/**
 * Las fotos (Fase 18, docs/adr/014-fotos.md). Catálogo nunca toca los archivos al subir: entrega un pase firmado
 * (URL prefirmada) y la app sube directo a la bodega (S3). Al confirmar, revisa lo que llegó.
 */
@Injectable()
export class FotosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FotosService.name);
  private readonly s3: ClienteS3;
  private bucketListo: Promise<void> | null = null;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: MenuCache,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.s3 = new ClienteS3(config.s3);
  }

  onModuleInit() {
    // Se intenta preparar la bodega al arrancar, pero catálogo no depende de ella: si no está, se reintenta en la próxima subida.
    void this.prepararBodega().catch(() => undefined);
    if (this.config.fotosBarridoMs > 0) {
      this.timer = setInterval(() => void this.barrer().catch((err) => this.logger.warn(`Barrido de fotos: ${(err as Error).message}`)), this.config.fotosBarridoMs);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Las URLs públicas de una foto. */
  dto(foto: Pick<FilaFoto, 'id' | 'comercioId' | 'productoId' | 'tipo'>): FotoDto {
    return { url: this.s3.urlPublica(this.clave(foto, 'grande')), miniatura_url: this.s3.urlPublica(this.clave(foto, 'miniatura')) };
  }

  /** La foto ACTIVA de cada producto pedido (los que no tienen, no aparecen). */
  async deProductos(productoIds: string[]): Promise<Map<string, FotoDto>> {
    if (productoIds.length === 0) return new Map();
    const fotos = await this.prisma.foto.findMany({ where: { productoId: { in: productoIds }, estado: 'ACTIVA' } });
    return new Map(fotos.map((f) => [f.productoId as string, this.dto(f)]));
  }

  /** La foto de cada comercio que tiene una. */
  async deComercios(): Promise<{ comercio_id: string; foto: FotoDto }[]> {
    const fotos = await this.prisma.foto.findMany({ where: { productoId: null, estado: 'ACTIVA' }, orderBy: { comercioId: 'asc' } });
    return fotos.map((f) => ({ comercio_id: f.comercioId, foto: this.dto(f) }));
  }

  /** El pase: dos URLs prefirmadas (grande y miniatura) para ESE tipo y ESOS tamaños exactos. */
  async pedirSubida(objetivo: Objetivo, pedido: { tipo: TipoFoto; bytes_grande: number; bytes_miniatura: number }): Promise<SubidaDto> {
    await this.exigirBodega();
    await this.exigirProducto(objetivo);

    const pendientes = await this.prisma.foto.findMany({
      where: { comercioId: objetivo.comercioId, estado: 'PENDIENTE', venceEn: { gt: new Date() } },
      orderBy: { venceEn: 'asc' },
      select: { venceEn: true },
    });
    if (pendientes.length >= MAX_SUBIDAS_PENDIENTES) {
      throw new DemasiadosIntentos(Math.max(1, Math.ceil((pendientes[0].venceEn.getTime() - Date.now()) / 1000)));
    }

    const ahora = new Date();
    const foto = await this.prisma.foto.create({
      data: {
        id: randomUUID(),
        comercioId: objetivo.comercioId,
        productoId: objetivo.tipo === 'producto' ? objetivo.productoId : null,
        estado: 'PENDIENTE',
        tipo: pedido.tipo,
        bytesGrande: pedido.bytes_grande,
        bytesMiniatura: pedido.bytes_miniatura,
        venceEn: new Date(ahora.getTime() + MS_PARA_CONFIRMAR),
      },
    });
    const pase = (version: 'grande' | 'miniatura', bytes: number) =>
      this.s3.prefirmarSubida(this.clave(foto, version), { tipo: pedido.tipo, bytes, cacheControl: CACHE_CONTROL_FOTOS }, SEGUNDOS_PARA_SUBIR, ahora);
    return {
      subida_id: foto.id,
      vence_en: new Date(ahora.getTime() + SEGUNDOS_PARA_SUBIR * 1000).toISOString(),
      confirmar_antes_de: foto.venceEn.toISOString(),
      grande: pase('grande', pedido.bytes_grande),
      miniatura: pase('miniatura', pedido.bytes_miniatura),
    };
  }

  /**
   * Confirma una subida: revisa los dos archivos y, si están bien, esa pasa a ser LA foto (la anterior se borra).
   * 404 si la subida no es de este objetivo o venció; 409 si falta algún archivo; 422 si lo subido no es lo declarado.
   */
  async confirmar(objetivo: Objetivo, subidaId: string): Promise<FotoDto> {
    await this.exigirProducto(objetivo);
    const foto = await this.prisma.foto.findFirst({
      where: { id: subidaId, comercioId: objetivo.comercioId, productoId: objetivo.tipo === 'producto' ? objetivo.productoId : null },
    });
    if (foto?.estado === 'ACTIVA') return this.dto(foto); // confirmar dos veces: lo mismo
    if (!foto || foto.estado !== 'PENDIENTE' || foto.venceEn <= new Date()) throw new HttpException('No existe esa subida, o ya venció', 404);

    await this.exigirBodega();
    let problema: string | null;
    try {
      problema = await this.revisarArchivos(foto);
    } catch (err) {
      this.logger.warn(`No se pudo revisar la subida ${foto.id}: ${(err as Error).message}`);
      throw new HttpException('El almacenamiento de fotos no responde. Intenta de nuevo en un rato.', 503);
    }
    if (problema === 'FALTA') throw new HttpException('Todavía falta subir alguno de los dos archivos', 409);
    if (problema) {
      await this.prisma.foto.updateMany({ where: { id: foto.id, estado: 'PENDIENTE' }, data: { estado: 'BORRANDO' } });
      await this.borrarArchivos([foto]);
      throw new NoProcesable('Archivo inválido', problema);
    }

    // Todo o nada: la anterior deja de ser la actual y esta pasa a serlo, en la misma transacción.
    const anteriores = await this.prisma.$transaction(async (tx) => {
      const dondeActiva = { comercioId: foto.comercioId, productoId: foto.productoId, estado: 'ACTIVA' as const };
      const viejas = await tx.foto.findMany({ where: dondeActiva });
      await tx.foto.updateMany({ where: dondeActiva, data: { estado: 'BORRANDO' } });
      const { count } = await tx.foto.updateMany({ where: { id: foto.id, estado: 'PENDIENTE' }, data: { estado: 'ACTIVA' } });
      if (count === 0) throw new HttpException('No existe esa subida, o ya venció', 404);
      return viejas;
    });
    await this.cambioEnMenu(foto.productoId, foto.comercioId);
    // Después del commit: si la bodega falla ahora, quedan en BORRANDO y las borra el barrido.
    await this.borrarArchivos(anteriores);
    return this.dto(foto);
  }

  /** Quita la foto (vuelve el ícono). Sin foto, no hace nada. */
  async quitar(objetivo: Objetivo): Promise<void> {
    await this.exigirProducto(objetivo);
    await this.retirar({ comercioId: objetivo.comercioId, productoId: objetivo.tipo === 'producto' ? objetivo.productoId : null });
  }

  /** Todas las fotos de un producto (al borrarlo): las activas y las que se estaban subiendo. */
  async retirarDeProducto(productoId: string): Promise<void> {
    await this.retirar({ productoId });
  }

  /**
   * El barrido: borra de la bodega los archivos de las subidas vencidas y de las fotos reemplazadas o quitadas,
   * y recién después sus filas. Si la bodega no responde, quedan para el próximo barrido.
   */
  async barrer(): Promise<void> {
    await this.prisma.foto.updateMany({ where: { estado: 'PENDIENTE', venceEn: { lte: new Date() } }, data: { estado: 'BORRANDO' } });
    const aBorrar = await this.prisma.foto.findMany({ where: { estado: 'BORRANDO' }, take: 100 });
    await this.borrarArchivos(aBorrar);
  }

  // ───────────── internos ─────────────

  private clave(foto: Pick<FilaFoto, 'id' | 'comercioId' | 'productoId' | 'tipo'>, version: 'grande' | 'miniatura') {
    const carpeta = foto.productoId ? `productos/${foto.productoId}` : `comercios/${foto.comercioId}`;
    return `${carpeta}/${foto.id}/${version}.${EXTENSION[foto.tipo as TipoFoto]}`;
  }

  private async retirar(donde: { comercioId?: string; productoId: string | null }) {
    const fotos = await this.prisma.foto.findMany({ where: { ...donde, estado: { in: ['ACTIVA', 'PENDIENTE'] } } });
    if (fotos.length === 0) return;
    await this.prisma.foto.updateMany({ where: { id: { in: fotos.map((f) => f.id) } }, data: { estado: 'BORRANDO' } });
    const comercioId = fotos[0].comercioId;
    if (donde.productoId) await this.cambioEnMenu(donde.productoId, comercioId);
    await this.borrarArchivos(fotos);
  }

  /** Borra los archivos y, si se pudo, la fila. Lo que falle queda en BORRANDO para el próximo barrido. */
  private async borrarArchivos(fotos: FilaFoto[]) {
    for (const foto of fotos) {
      try {
        await this.s3.borrar(this.clave(foto, 'grande'));
        await this.s3.borrar(this.clave(foto, 'miniatura'));
        await this.prisma.foto.deleteMany({ where: { id: foto.id, estado: 'BORRANDO' } });
      } catch (err) {
        this.logger.warn(`No se pudieron borrar los archivos de la foto ${foto.id}: ${(err as Error).message}`);
      }
    }
  }

  /** null si los dos archivos están bien; 'FALTA' si falta alguno; si no, el motivo por el que no sirven. */
  private async revisarArchivos(foto: FilaFoto): Promise<string | 'FALTA' | null> {
    const versiones = [
      { version: 'grande' as const, bytes: foto.bytesGrande },
      { version: 'miniatura' as const, bytes: foto.bytesMiniatura },
    ];
    const vistos = await Promise.all(versiones.map(({ version }) => this.s3.mirar(this.clave(foto, version))));
    if (vistos.some((v) => v === null)) return 'FALTA';
    for (const [i, { version, bytes }] of versiones.entries()) {
      const visto = vistos[i]!;
      if (visto.bytes !== bytes) return `La versión ${version} pesa ${visto.bytes} bytes y se declararon ${bytes}`;
      if (visto.tipo !== foto.tipo) return `La versión ${version} es ${visto.tipo ?? 'de tipo desconocido'} y se declaró ${foto.tipo}`;
      const inicio = await this.s3.leerInicio(this.clave(foto, version), 12);
      if (!inicio || !pareceDeTipo(inicio, foto.tipo as TipoFoto)) return `La versión ${version} no es una imagen ${foto.tipo}`;
    }
    return null;
  }

  /** 404 si el producto no existe o es de otro comercio (no se distingue a propósito). */
  private async exigirProducto(objetivo: Objetivo) {
    if (objetivo.tipo !== 'producto') return;
    const existe = await this.prisma.producto.count({ where: { id: objetivo.productoId, comercioId: objetivo.comercioId } });
    if (!existe) throw new NotFoundException(`No existe el producto ${objetivo.productoId}`);
  }

  /** La foto de un producto cambió: el menú guardado en Redis ya no sirve. */
  private async cambioEnMenu(productoId: string | null, comercioId: string) {
    if (productoId) await this.cache.invalidar(comercioId);
  }

  private prepararBodega(): Promise<void> {
    this.bucketListo ??= this.s3.prepararBucket().catch((err) => {
      this.bucketListo = null; // la próxima vez se vuelve a intentar
      this.logger.warn(`El almacenamiento de fotos no responde: ${(err as Error).message}`);
      throw err;
    });
    return this.bucketListo;
  }

  private async exigirBodega() {
    try {
      await this.prepararBodega();
    } catch {
      throw new HttpException('El almacenamiento de fotos no responde. Intenta de nuevo en un rato.', 503);
    }
  }
}
