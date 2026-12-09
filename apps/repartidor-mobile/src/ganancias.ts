// Fase 20: lo que el repartidor ve de sí mismo (docs/adr/016-calificaciones-y-propinas.md). Sin pantalla.

/** GET /repartidores/me/calificacion (despacho v0.6.0). */
export interface MiCalificacion {
  promedio: number | null;
  cantidad: number;
}

/** GET /pagos/propinas/recibidas (pagos v0.3.0). */
export interface PropinasRecibidas {
  moneda: string;
  total_centavos: number;
  cantidad: number;
  propinas: { pago_id: string; pedido_id: string; monto_centavos: number; recibida_en: string }[];
}

const unDecimal = new Intl.NumberFormat('es-NI', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function textoCalificacion(c: MiCalificacion): string {
  if (c.promedio === null || c.cantidad === 0) return 'Todavía sin calificaciones';
  return `★ ${unDecimal.format(c.promedio)} · ${c.cantidad} ${c.cantidad === 1 ? 'calificación' : 'calificaciones'}`;
}

export function textoPropinas(p: PropinasRecibidas): string {
  if (p.cantidad === 0) return 'Todavía sin propinas';
  const monto = new Intl.NumberFormat('es-NI', { style: 'currency', currency: p.moneda }).format(p.total_centavos / 100);
  return `${monto} en ${p.cantidad} ${p.cantidad === 1 ? 'propina' : 'propinas'}`;
}

/** (Fase 21) GET /ganancias/me (pagos v0.4.0): lo que dice el libro contable. */
export interface DiaDeGanancias {
  dia: string;
  total_centavos: number;
  entregas: number;
  propinas: number;
}

export interface MovimientoDeGanancias {
  asiento_id: string;
  tipo: 'ENTREGA' | 'PROPINA';
  pedido_id: string;
  monto_centavos: number;
  revierte_a: string | null;
  creado_en: string;
}

export interface MisGanancias {
  moneda: string;
  zona_horaria: string;
  saldo_centavos: number;
  hoy_centavos: number;
  por_dia: DiaDeGanancias[];
  movimientos: MovimientoDeGanancias[];
}

const formatoCordobas = new Intl.NumberFormat('es-NI', { style: 'currency', currency: 'NIO' });

export function cordobas(centavos: number): string {
  return formatoCordobas.format(centavos / 100);
}

const formatoDiaCorto = new Intl.DateTimeFormat('es-NI', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** "Hoy", "Ayer" o "lun 7 dic". Los días ya vienen en la hora de Managua. */
export function nombreDelDia(dia: string, hoy: string): string {
  if (dia === hoy) return 'Hoy';
  const ayer = new Date(`${hoy}T00:00:00Z`);
  ayer.setUTCDate(ayer.getUTCDate() - 1);
  if (dia === ayer.toISOString().slice(0, 10)) return 'Ayer';
  return formatoDiaCorto.format(new Date(`${dia}T12:00:00Z`)).replace(',', '');
}

/** El ancho (0 a 1) de la barra de cada día, relativo al mejor. Un día en negativo (por una corrección) va en 0. */
export function anchosDeBarras(dias: DiaDeGanancias[]): number[] {
  const mejor = Math.max(0, ...dias.map((d) => d.total_centavos));
  return dias.map((d) => (mejor > 0 ? Math.max(0, d.total_centavos) / mejor : 0));
}

export function textoMovimiento(m: MovimientoDeGanancias): string {
  const pedido = `#${m.pedido_id.slice(0, 8)}`;
  if (m.revierte_a) return `Corrección de la ${m.tipo === 'ENTREGA' ? 'entrega' : 'propina'} ${pedido}`;
  return `${m.tipo === 'ENTREGA' ? 'Entrega' : 'Propina'} ${pedido}`;
}
