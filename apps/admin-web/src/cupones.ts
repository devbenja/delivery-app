// Fase 22 (docs/adr/018-cupones.md): los cupones en el panel de administración (de la plataforma o de un comercio). Contrato: contracts/api/pedidos.openapi.yaml v0.9.0
// (Cupon, CrearCuponRequest), por el gateway (/api/cupones).
import { formatearPrecio, parsearPrecio } from './dinero';

export interface Cupon {
  id: string;
  codigo: string;
  descripcion: string;
  comercio_id: string | null;
  tipo: 'PORCENTAJE' | 'MONTO_FIJO';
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

export type CrearCupon = Omit<Cupon, 'id' | 'comercio_id' | 'tope_centavos' | 'minimo_compra_centavos' | 'vigente_desde' | 'usos' | 'activo' | 'creado_en' | 'limite_por_cliente'> & {
  tope_centavos?: number;
  minimo_compra_centavos?: number;
  vigente_desde?: string;
  limite_por_cliente: number;
  /** null o ausente = de la plataforma. */
  comercio_id?: string | null;
};

export type Tono = 'exito' | 'neutro' | 'aviso' | 'peligro';

/** Qué le pasa al cupón ahora: lo que muestra la insignia. */
export function estadoDelCupon(c: Cupon, ahora = new Date()): { texto: string; tono: Tono } {
  if (!c.activo) return { texto: 'Desactivado', tono: 'neutro' };
  if (ahora >= new Date(c.vigente_hasta)) return { texto: 'Vencido', tono: 'neutro' };
  if (ahora < new Date(c.vigente_desde)) return { texto: 'Programado', tono: 'aviso' };
  if (c.usos >= c.limite_usos) return { texto: 'Agotado', tono: 'peligro' };
  return { texto: 'Activo', tono: 'exito' };
}

export function textoDescuento(c: Pick<Cupon, 'tipo' | 'valor' | 'tope_centavos' | 'minimo_compra_centavos'>): string {
  const base = c.tipo === 'PORCENTAJE' ? `${c.valor} % de descuento${c.tope_centavos ? ` (hasta ${formatearPrecio(c.tope_centavos)})` : ''}` : `${formatearPrecio(c.valor)} de descuento`;
  return c.minimo_compra_centavos > 0 ? `${base} · compra mínima ${formatearPrecio(c.minimo_compra_centavos)}` : base;
}

/** "31 dic 2026", en hora de Managua. */
export const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString('es-NI', { timeZone: 'America/Managua', day: 'numeric', month: 'short', year: 'numeric' });

export interface Formulario {
  codigo: string;
  descripcion: string;
  tipo: 'PORCENTAJE' | 'MONTO_FIJO';
  /** El porcentaje, o los córdobas del monto fijo. */
  valor: string;
  /** Córdobas; vacío = sin tope. Solo porcentaje. */
  tope: string;
  /** Córdobas; vacío = sin mínimo. */
  minimo: string;
  /** yyyy-mm-dd; vacío = desde ya. */
  empiezaEl: string;
  /** yyyy-mm-dd: vale hasta el final de ese día, hora de Managua. */
  venceEl: string;
  usos: string;
  porCliente: string;
  /** El id del comercio; vacío = un cupón de la plataforma, que vale en todos. */
  comercio: string;
}

export const FORMULARIO_VACIO: Formulario = { codigo: '', descripcion: '', tipo: 'PORCENTAJE', valor: '', tope: '', minimo: '', empiezaEl: '', venceEl: '', usos: '', porCliente: '1', comercio: '' };

const entero = (texto: string, min: number, max: number) => (/^\d+$/.test(texto.trim()) && +texto >= min && +texto <= max ? +texto : undefined);

/** El formulario → el cuerpo de POST /api/cupones, o la lista de lo que está mal. */
export function cuerpoDelFormulario(f: Formulario): { cuerpo: CrearCupon } | { errores: string[] } {
  const errores: string[] = [];
  const codigo = f.codigo.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,19}$/.test(codigo)) errores.push('Código: de 4 a 20 letras, números o guiones');
  const descripcion = f.descripcion.trim();
  if (descripcion.length < 3 || descripcion.length > 120) errores.push('Descripción: escribe de 3 a 120 caracteres');

  const valor = f.tipo === 'PORCENTAJE' ? entero(f.valor, 1, 100) : parsearPrecio(f.valor);
  if (valor === undefined) errores.push(f.tipo === 'PORCENTAJE' ? 'Descuento: un porcentaje va de 1 a 100' : 'Descuento: escribe un monto en córdobas');
  const tope = f.tipo === 'PORCENTAJE' && f.tope.trim() ? parsearPrecio(f.tope) : undefined;
  if (f.tipo === 'PORCENTAJE' && f.tope.trim() && tope === undefined) errores.push('Tope: escribe un monto en córdobas');
  const minimo = f.minimo.trim() ? parsearPrecio(f.minimo) : 0;
  if (minimo === undefined) errores.push('Compra mínima: escribe un monto en córdobas');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.venceEl)) errores.push('Vence el: elige una fecha');
  if (f.empiezaEl && f.venceEl && f.empiezaEl > f.venceEl) errores.push('Empieza el: debe ser antes de la fecha en que vence');

  const usos = entero(f.usos, 1, 1_000_000);
  if (usos === undefined) errores.push('Usos en total: un número entero desde 1');
  const porCliente = entero(f.porCliente, 1, 100);
  if (porCliente === undefined) errores.push('Usos por cliente: un número entero de 1 a 100');
  const comercio = f.comercio.trim().toLowerCase();
  if (comercio && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(comercio)) errores.push('Comercio: pega el id completo, o déjalo vacío para toda la plataforma');

  if (errores.length) return { errores };
  return {
    cuerpo: {
      codigo,
      descripcion,
      tipo: f.tipo,
      valor: valor!,
      ...(tope !== undefined && { tope_centavos: tope }),
      ...(minimo ? { minimo_compra_centavos: minimo } : {}),
      ...(f.empiezaEl && { vigente_desde: `${f.empiezaEl}T00:00:00-06:00` }),
      vigente_hasta: `${f.venceEl}T23:59:59-06:00`,
      limite_usos: usos!,
      limite_por_cliente: porCliente!,
      ...(comercio && { comercio_id: comercio }),
    },
  };
}
