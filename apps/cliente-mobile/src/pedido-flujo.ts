// Textos y reglas del flujo de compra (saga del pedido, docs/adr/004-saga-del-pedido.md).

export type EstadoPedido = 'CREADO' | 'PENDIENTE_PAGO' | 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';
export type MotivoCancelacion = 'SIN_STOCK' | 'PRODUCTO_NO_ENCONTRADO' | 'PRECIO_DISTINTO' | 'CANCELADO_POR_CLIENTE' | 'PAGO_VENCIDO' | 'RECHAZADO_POR_COMERCIO';
export type MotivoRechazo = 'FONDOS_INSUFICIENTES' | 'TARJETA_VENCIDA' | 'TARJETA_RECHAZADA';
export type Pantalla = 'reservando' | 'pagar' | 'seguimiento' | 'cancelado';

/** CREADO = el catálogo está reservando; PENDIENTE_PAGO = falta pagar; desde CONFIRMADO, a seguir la moto. */
export function pantallaDelPedido(estado: EstadoPedido): Pantalla {
  if (estado === 'CREADO') return 'reservando';
  if (estado === 'PENDIENTE_PAGO') return 'pagar';
  if (estado === 'CANCELADO') return 'cancelado';
  return 'seguimiento';
}

/** Las etapas que ve el cliente en la barra de progreso (varios estados internos caen en la misma). */
export const PASOS_DEL_PEDIDO = ['Reserva', 'Pago', 'Cocina', 'En camino'] as const;

/** En qué etapa de PASOS_DEL_PEDIDO va el pedido; -1 si se canceló. */
export function pasoDelPedido(estado: EstadoPedido): number {
  switch (estado) {
    case 'CREADO':
      return 0;
    case 'PENDIENTE_PAGO':
      return 1;
    case 'CONFIRMADO':
    case 'EN_PREPARACION':
    case 'LISTO_PARA_RETIRO':
      return 2;
    case 'EN_CAMINO':
    case 'ENTREGADO':
      return 3;
    case 'CANCELADO':
      return -1;
  }
}

const MOTIVOS: Record<MotivoCancelacion, string> = {
  SIN_STOCK: 'Se agotó uno de los productos antes de reservarlo.',
  PRODUCTO_NO_ENCONTRADO: 'Uno de los productos ya no está en el menú.',
  PRECIO_DISTINTO: 'Cambió el precio de un producto. Revisa el menú y vuelve a pedir.',
  CANCELADO_POR_CLIENTE: 'Cancelaste el pedido. No se te cobró nada.',
  PAGO_VENCIDO: 'Pasó el tiempo para pagar y los productos volvieron al menú.',
  RECHAZADO_POR_COMERCIO: 'El comercio no pudo tomar tu pedido. Te devolvimos el dinero a la tarjeta.',
};

export const textoMotivo = (m: MotivoCancelacion | null): string => (m ? MOTIVOS[m] : 'El pedido fue cancelado.');

const RECHAZOS: Record<MotivoRechazo, string> = {
  FONDOS_INSUFICIENTES: 'La tarjeta no tiene fondos suficientes.',
  TARJETA_VENCIDA: 'La tarjeta está vencida.',
  TARJETA_RECHAZADA: 'El banco rechazó la tarjeta.',
};

export const textoRechazo = (m: MotivoRechazo | null): string => (m ? RECHAZOS[m] : 'La tarjeta fue rechazada.');

const cordobas = new Intl.NumberFormat('es-NI', { style: 'currency', currency: 'NIO' });

/** 145050 → "C$1,450.50" (los montos viajan en centavos). */
export const formatearPrecio = (centavos: number): string => cordobas.format(centavos / 100);

/** Puntos de entrega de la v1: barrios de Managua (todavía no hay buscador de direcciones). */
export const BARRIOS_MANAGUA = [
  { calle: 'Centro de Managua', lat: 12.1364, lng: -86.2514 },
  { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.256 },
  { calle: 'Bolonia, Managua', lat: 12.142, lng: -86.274 },
  { calle: 'Los Robles, Managua', lat: 12.1153, lng: -86.2615 },
  { calle: 'Villa Fontana, Managua', lat: 12.1035, lng: -86.2705 },
] as const;

/**
 * Tarjetas de la pasarela simulada (services/pagos). En producción la pasarela entrega el token
 * a cambio de la tarjeta: la app nunca ve ni manda el número.
 */
export const TARJETAS_DE_PRUEBA = [
  { token: 'tok_visa_aprobada', etiqueta: 'Visa •••• 4242 (aprobada)', marca: 'VISA', ultimos4: '4242', resultado: 'Se aprueba' },
  { token: 'tok_mastercard_aprobada', etiqueta: 'Mastercard •••• 4444 (aprobada)', marca: 'MC', ultimos4: '4444', resultado: 'Se aprueba' },
  { token: 'tok_fondos_insuficientes', etiqueta: 'Visa •••• 0002 (sin fondos)', marca: 'VISA', ultimos4: '0002', resultado: 'Sin fondos' },
  { token: 'tok_tarjeta_vencida', etiqueta: 'Mastercard •••• 0069 (vencida)', marca: 'MC', ultimos4: '0069', resultado: 'Vencida' },
] as const;

/** UUID v4 para la Idempotency-Key. Usa crypto.randomUUID si el motor lo trae. */
export function nuevaClave(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Un intento de pago = una clave. Se repite la clave si el mismo intento se reintenta (sin respuesta,
 * 409 "en curso" o 502), y se genera otra al cambiar de tarjeta o cuando el intento anterior ya terminó.
 */
export class IntentoDePago {
  private actual: { clave: string; token: string } | null = null;

  clavePara(token: string): string {
    if (!this.actual || this.actual.token !== token) this.actual = { clave: nuevaClave(), token };
    return this.actual.clave;
  }

  /** El servidor dio una respuesta final (201): el próximo toque en "Pagar" es un intento nuevo. */
  terminado(): void {
    this.actual = null;
  }
}
