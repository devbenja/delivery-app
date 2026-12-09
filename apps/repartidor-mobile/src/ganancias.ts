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
