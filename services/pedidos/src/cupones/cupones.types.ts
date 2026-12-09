// Tipos que reflejan los esquemas de cupones de contracts/api/pedidos.openapi.yaml (v0.9.0), en snake_case.
import type { Cupon } from '../generated/prisma/client';

export type TipoCupon = 'PORCENTAJE' | 'MONTO_FIJO';

export interface CrearCuponDto {
  codigo: string;
  descripcion: string;
  tipo: TipoCupon;
  valor: number;
  tope_centavos?: number;
  minimo_compra_centavos?: number;
  vigente_desde?: string;
  vigente_hasta: string;
  limite_usos: number;
  limite_por_cliente?: number;
  comercio_id?: string | null;
}

export interface CuponDto {
  id: string;
  codigo: string;
  descripcion: string;
  comercio_id: string | null;
  tipo: TipoCupon;
  valor: number;
  tope_centavos: number | null;
  minimo_compra_centavos: number;
  vigente_desde: string;
  vigente_hasta: string;
  limite_usos: number;
  limite_por_cliente: number;
  usos: number;
  activo: boolean;
  creado_en: string;
}

export interface ValidarCuponDto {
  codigo: string;
  comercio_id: string;
  subtotal_centavos: number;
}

export interface CuponAplicableDto {
  codigo: string;
  descripcion: string;
  descuento_centavos: number;
}

export function aCuponDto(c: Cupon): CuponDto {
  return {
    id: c.id,
    codigo: c.codigo,
    descripcion: c.descripcion,
    comercio_id: c.comercioId,
    tipo: c.tipo,
    valor: c.valor,
    tope_centavos: c.topeCentavos,
    minimo_compra_centavos: c.minimoCompraCentavos,
    vigente_desde: c.vigenteDesde.toISOString(),
    vigente_hasta: c.vigenteHasta.toISOString(),
    limite_usos: c.limiteUsos,
    limite_por_cliente: c.limitePorCliente,
    usos: c.usos,
    activo: c.activo,
    creado_en: c.creadoEn.toISOString(),
  };
}
