// Fase 22 (docs/adr/018-cupones.md): el cupón en el carrito. POST /cupones/validar muestra el descuento, pero no
// reserva nada: el canje de verdad ocurre al crear el pedido (codigo_cupon), y ahí puede fallar si se agotó.

/** Letras, números y guiones; de 4 a 20 (contracts/api/pedidos.openapi.yaml, CodigoCupon). */
const PATRON = /^[A-Z0-9][A-Z0-9-]{3,19}$/;

export const normalizarCodigo = (codigo: string) => codigo.trim().toUpperCase();
export const codigoValido = (codigo: string) => PATRON.test(normalizarCodigo(codigo));

/** Lo que respondió POST /cupones/validar, y para qué subtotal. */
export interface CuponAplicado {
  codigo: string;
  descripcion: string;
  descuento_centavos: number;
  subtotal_centavos: number;
}

/** El descuento sale solo de los productos: el envío se paga entero. */
export function totalConDescuento(subtotalCentavos: number, descuentoCentavos: number, envioCentavos: number): number {
  return subtotalCentavos - Math.min(descuentoCentavos, subtotalCentavos) + envioCentavos;
}

/** El cupón aplicado sigue valiendo solo si el carrito suma lo mismo; si cambió, hay que volver a validarlo. */
export function cuponParaElCarrito(c: CuponAplicado | null, subtotalCentavos: number): CuponAplicado | null {
  return c && c.subtotal_centavos === subtotalCentavos ? c : null;
}
