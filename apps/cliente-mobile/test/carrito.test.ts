// El carrito es lógica pura: se prueba sin pantallas.
import { agregar, cantidadDe, carritoVacio, itemsDelPedido, quitar, totalCentavos, unidades, type ProductoMenu } from '../src/carrito';

const gallo: ProductoMenu = { id: 'p1', nombre: 'Gallo pinto', precio_centavos: 8000, moneda: 'NIO', stock: 3, disponible: true };
const quesillo: ProductoMenu = { id: 'p2', nombre: 'Quesillo', precio_centavos: 6050, moneda: 'NIO', stock: 10, disponible: true };
const agotado: ProductoMenu = { id: 'p3', nombre: 'Vigorón', precio_centavos: 12000, moneda: 'NIO', stock: 0, disponible: false };

describe('carrito', () => {
  it('suma unidades y calcula el total en centavos', () => {
    let c = carritoVacio('com-1');
    c = agregar(c, gallo);
    c = agregar(c, gallo);
    c = agregar(c, quesillo);

    expect(cantidadDe(c, 'p1')).toBe(2);
    expect(unidades(c)).toBe(3);
    expect(totalCentavos(c)).toBe(2 * 8000 + 6050);
  });

  it('no deja pasar del stock ni agregar un producto agotado', () => {
    let c = carritoVacio('com-1');
    for (let i = 0; i < 5; i++) c = agregar(c, gallo);
    c = agregar(c, agotado);

    expect(cantidadDe(c, 'p1')).toBe(3);
    expect(cantidadDe(c, 'p3')).toBe(0);
  });

  it('no pasa de 99 unidades por producto (límite del contrato)', () => {
    let c = carritoVacio('com-1');
    const mucho = { ...quesillo, stock: 500 };
    for (let i = 0; i < 120; i++) c = agregar(c, mucho);
    expect(cantidadDe(c, 'p2')).toBe(99);
  });

  it('quitar resta de a uno y saca el producto al llegar a cero', () => {
    let c = agregar(agregar(carritoVacio('com-1'), gallo), gallo);
    c = quitar(c, 'p1');
    expect(cantidadDe(c, 'p1')).toBe(1);
    c = quitar(c, 'p1');
    expect(c.lineas).toHaveLength(0);
    expect(quitar(c, 'p1')).toEqual(c);
  });

  it('no cambia el carrito original (inmutable, como pide React)', () => {
    const c = carritoVacio('com-1');
    agregar(c, gallo);
    expect(c.lineas).toHaveLength(0);
  });

  it('arma los items del pedido como pide el contrato (ItemPedido)', () => {
    const c = agregar(agregar(agregar(carritoVacio('com-1'), gallo), quesillo), gallo);
    expect(itemsDelPedido(c)).toEqual([
      { producto_id: 'p1', nombre: 'Gallo pinto', cantidad: 2, precio_unitario_centavos: 8000 },
      { producto_id: 'p2', nombre: 'Quesillo', cantidad: 1, precio_unitario_centavos: 6050 },
    ]);
  });
});
