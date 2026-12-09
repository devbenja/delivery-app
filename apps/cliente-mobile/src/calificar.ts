// Fase 20 (docs/adr/016-calificaciones-y-propinas.md): calificar al comercio y al repartidor, y dejar propina.
// Sin pantallas: se prueba en Node. La pantalla está en src/CalificarPantalla.tsx.
import type { Pedido } from './api';
import { nuevaClave } from './pedido-flujo';

/** Hasta cuándo se puede calificar (y dejar propina) después de la entrega: lo mismo que exigen pedidos y pagos. */
export const PLAZO_CALIFICAR_MS = 7 * 24 * 3_600_000;

/** C$20, C$40 y C$60: dentro de lo que acepta pagos (C$10 a C$1,000). */
export const PROPINAS_SUGERIDAS = [2000, 4000, 6000] as const;

const MAX_COMENTARIO = 500;

/** Un pedido entregado, todavía sin calificar y dentro de los 7 días. */
export function puedeCalificar(p: Pedido, ahora = Date.now()): boolean {
  if (p.estado !== 'ENTREGADO' || !p.entregado_en || p.calificacion !== null) return false;
  return ahora - Date.parse(p.entregado_en) <= PLAZO_CALIFICAR_MS;
}

export interface Opinion {
  estrellas: number;
  comentario?: string;
}

/** El cuerpo de POST /pedidos/{id}/calificacion. Los comentarios vacíos no viajan. */
export function cuerpoCalificacion(e: { comercio: number; repartidor: number; comentarioComercio?: string; comentarioRepartidor?: string }): {
  comercio: Opinion;
  repartidor: Opinion;
} {
  const opinion = (estrellas: number, comentario?: string): Opinion => {
    if (!Number.isInteger(estrellas) || estrellas < 1 || estrellas > 5) throw new Error('Elige de 1 a 5 estrellas');
    const texto = comentario?.trim().slice(0, MAX_COMENTARIO);
    return texto ? { estrellas, comentario: texto } : { estrellas };
  };
  return { comercio: opinion(e.comercio, e.comentarioComercio), repartidor: opinion(e.repartidor, e.comentarioRepartidor) };
}

const unDecimal = new Intl.NumberFormat('es-NI', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** "★ 4.6 (23)", o "Nuevo" si todavía nadie calificó. */
export function textoPromedio(p: { promedio: number; cantidad: number } | null | undefined): string {
  return p ? `★ ${unDecimal.format(p.promedio)} (${p.cantidad})` : 'Nuevo';
}

/**
 * Como IntentoDePago: una Idempotency-Key por intento. Reintentar el mismo intento (mismo monto y tarjeta) repite
 * la clave, así pagos no cobra dos veces; cambiar el monto o la tarjeta es un intento nuevo.
 */
export class IntentoDePropina {
  private actual: { clave: string; monto: number; token: string } | null = null;

  clavePara(monto: number, token: string): string {
    if (!this.actual || this.actual.monto !== monto || this.actual.token !== token) this.actual = { clave: nuevaClave(), monto, token };
    return this.actual.clave;
  }

  terminado(): void {
    this.actual = null;
  }
}
