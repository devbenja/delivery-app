// Fase 22 (docs/adr/018-cupones.md): las reglas de un cupón, sin base de datos. Las usa el canje (con la fila del
// cupón bloqueada) y la vista previa de POST /cupones/validar.
import type { Cupon } from '../generated/prisma/client';

/** Los códigos se comparan sin importar mayúsculas: se guardan y se buscan en mayúsculas. */
export const normalizarCodigo = (codigo: string) => codigo.trim().toUpperCase();

/** Lo que descuenta de los productos: el porcentaje hacia abajo y con su tope; nunca más que `maximo`. */
export function calcularDescuento(c: Pick<Cupon, 'tipo' | 'valor' | 'topeCentavos'>, subtotalCentavos: number, maximo = subtotalCentavos): number {
  const bruto = c.tipo === 'PORCENTAJE' ? Math.floor((subtotalCentavos * c.valor) / 100) : c.valor;
  const conTope = c.topeCentavos !== null ? Math.min(bruto, c.topeCentavos) : bruto;
  return Math.max(0, Math.min(conTope, subtotalCentavos, maximo));
}

const cordobas = (centavos: number) => `C$${(centavos / 100).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (d: Date) => d.toLocaleString('es-NI', { timeZone: 'America/Managua', dateStyle: 'medium', timeStyle: 'short' });

export interface Contexto {
  comercioId: string;
  subtotalCentavos: number;
  ahora: Date;
  /** Cuántas veces ya lo usó este cliente (canjes sin devolver). */
  usosDelCliente: number;
}

/** Por qué este cupón no sirve para esta compra, en palabras para el cliente; null si sirve. */
export function motivoInvalido(codigo: string, c: Cupon | null, x: Contexto): string | null {
  if (!c) return `El cupón ${codigo} no existe.`;
  if (!c.activo) return `El cupón ${c.codigo} ya no está disponible.`;
  if (c.comercioId !== null && c.comercioId !== x.comercioId) return `El cupón ${c.codigo} no vale en este comercio.`;
  if (x.ahora < c.vigenteDesde) return `El cupón ${c.codigo} todavía no se puede usar: empieza el ${fecha(c.vigenteDesde)}.`;
  if (x.ahora >= c.vigenteHasta) return `El cupón ${c.codigo} venció el ${fecha(c.vigenteHasta)}.`;
  if (x.subtotalCentavos < c.minimoCompraCentavos) {
    return `El cupón ${c.codigo} pide un mínimo de compra de ${cordobas(c.minimoCompraCentavos)} en productos (sin el envío).`;
  }
  if (c.usos >= c.limiteUsos) return `El cupón ${c.codigo} ya no tiene usos disponibles.`;
  if (x.usosDelCliente >= c.limitePorCliente) {
    const n = c.limitePorCliente;
    return `El cupón ${c.codigo} vale ${n === 1 ? 'una vez' : `${n} veces`} por cliente y ya usaste ${n === 1 ? 'la tuya' : 'todas'}.`;
  }
  return null;
}
