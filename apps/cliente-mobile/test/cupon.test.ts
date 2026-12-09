// Fase 22: el cupón en el carrito. El canje de verdad es al crear el pedido; acá solo se muestra el descuento.
import { codigoValido, cuponParaElCarrito, normalizarCodigo, totalConDescuento, type CuponAplicado } from '../src/cupon';

const aplicado = (subtotal: number, descuento = 500): CuponAplicado => ({ codigo: 'BIENVENIDA', descripcion: 'C$5 de regalo', descuento_centavos: descuento, subtotal_centavos: subtotal });

describe('el código', () => {
  it('se escribe como sea: sin espacios a los lados y en mayúsculas', () => {
    expect(normalizarCodigo('  bienvenida ')).toBe('BIENVENIDA');
  });

  it.each([
    ['vigoron-2x1', true],
    ['ABCD', true],
    ['abc', false],
    ['-ABCD', false],
    ['DOS PALABRAS', false],
    ['A'.repeat(21), false],
  ])('%s → válido: %s', (codigo, valido) => {
    expect(codigoValido(codigo)).toBe(valido);
  });
});

describe('el total', () => {
  it('el descuento sale de los productos; el envío se paga entero', () => {
    expect(totalConDescuento(3300, 660, 6000)).toBe(8640);
    expect(totalConDescuento(3300, 0, 6000)).toBe(9300);
  });

  it('un descuento mayor que los productos los deja en cero, no toca el envío', () => {
    expect(totalConDescuento(3300, 99_999, 6000)).toBe(6000);
  });
});

describe('cuponParaElCarrito', () => {
  it('vale mientras el carrito sume lo mismo que cuando se aplicó', () => {
    expect(cuponParaElCarrito(aplicado(3300), 3300)).toEqual(aplicado(3300));
  });

  it('si el carrito cambió, hay que volver a validarlo (puede no llegar al mínimo, o descontar otra cosa)', () => {
    expect(cuponParaElCarrito(aplicado(3300), 4100)).toBeNull();
    expect(cuponParaElCarrito(null, 3300)).toBeNull();
  });
});
