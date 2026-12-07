// "Mis pedidos" (Fase 13): la lógica de la pantalla, sin pantalla.
// Contrato: contracts/api/pedidos.openapi.yaml v0.5.0 (GET /pedidos con cursor).
import type { Pedido } from '../src/api';
import type { ProductoMenu } from '../src/carrito';
import { carritoParaRepetir, etiquetaEstado, juntarPaginas, resumenDeItems } from '../src/mis-pedidos';

const producto = (id: string, nombre: string, precio: number, stock = 10): ProductoMenu => ({
  id,
  nombre,
  precio_centavos: precio,
  moneda: 'NIO',
  stock,
  disponible: stock > 0,
});

const pedido = (items: [string, string, number, number][], extra: Partial<Pedido> = {}): Pedido => ({
  id: 'p-1',
  comercio_id: 'c-1',
  estado: 'ENTREGADO',
  subtotal_centavos: 0,
  costo_envio_centavos: 0,
  total_centavos: 0,
  moneda: 'NIO',
  motivo_cancelacion: null,
  vence_pago_en: '2026-12-06T15:00:00Z',
  creado_en: '2026-12-06T15:00:00Z',
  items: items.map(([producto_id, nombre, cantidad, precio_unitario_centavos]) => ({ producto_id, nombre, cantidad, precio_unitario_centavos })),
  ...extra,
});

describe('carritoParaRepetir: "Volver a pedir" con el menú de HOY', () => {
  it('arma el carrito con las mismas cantidades', () => {
    const menu = [producto('a', 'Nacatamal', 12000), producto('b', 'Tiste', 4000)];

    const { carrito, avisos } = carritoParaRepetir(pedido([['a', 'Nacatamal', 2, 12000], ['b', 'Tiste', 1, 4000]]), menu);

    expect(carrito.comercioId).toBe('c-1');
    expect(carrito.lineas.map((l) => [l.producto.nombre, l.cantidad])).toEqual([['Nacatamal', 2], ['Tiste', 1]]);
    expect(avisos).toEqual([]);
  });

  it('lo que ya no está o se agotó queda afuera, y lo dice', () => {
    const menu = [producto('a', 'Nacatamal', 12000), producto('b', 'Tiste', 4000, 0)];

    const { carrito, avisos } = carritoParaRepetir(pedido([['a', 'Nacatamal', 1, 12000], ['b', 'Tiste', 1, 4000], ['z', 'Vigorón', 1, 15000]]), menu);

    expect(carrito.lineas.map((l) => l.producto.nombre)).toEqual(['Nacatamal']);
    expect(avisos).toEqual(['Tiste está agotado.', 'Vigorón ya no está en el menú.']);
  });

  it('si queda menos stock que lo que pediste, pone lo que hay', () => {
    const { carrito, avisos } = carritoParaRepetir(pedido([['a', 'Nacatamal', 5, 12000]]), [producto('a', 'Nacatamal', 12000, 3)]);

    expect(carrito.lineas[0].cantidad).toBe(3);
    expect(avisos).toEqual(['De Nacatamal solo quedan 3.']);
  });

  it('usa el precio de hoy y avisa si cambió (el catálogo rechazaría el precio viejo)', () => {
    const { carrito, avisos } = carritoParaRepetir(pedido([['a', 'Nacatamal', 1, 12000]]), [producto('a', 'Nacatamal', 13500)]);

    expect(carrito.lineas[0].producto.precio_centavos).toBe(13500);
    expect(avisos).toEqual(['Nacatamal cambió de precio: C$120.00 → C$135.00.']);
  });
});

describe('textos de la lista', () => {
  it('resumenDeItems junta los primeros y cuenta el resto', () => {
    expect(resumenDeItems(pedido([['a', 'Nacatamal', 2, 1]]))).toBe('2× Nacatamal');
    expect(resumenDeItems(pedido([['a', 'Nacatamal', 2, 1], ['b', 'Tiste', 1, 1]]))).toBe('2× Nacatamal, 1× Tiste');
    expect(resumenDeItems(pedido([['a', 'A', 1, 1], ['b', 'B', 1, 1], ['c', 'C', 1, 1], ['d', 'D', 2, 1]]))).toBe('1× A, 1× B y 2 más');
  });

  it('etiquetaEstado: cada estado en palabras del cliente, con su tono', () => {
    expect(etiquetaEstado(pedido([], { estado: 'ENTREGADO' }))).toEqual({ texto: 'Entregado', tono: 'exito' });
    expect(etiquetaEstado(pedido([], { estado: 'EN_CAMINO' }))).toEqual({ texto: 'En camino', tono: 'marca' });
    expect(etiquetaEstado(pedido([], { estado: 'EN_PREPARACION' }))).toEqual({ texto: 'En la cocina', tono: 'aviso' });
    expect(etiquetaEstado(pedido([], { estado: 'PENDIENTE_PAGO' }))).toEqual({ texto: 'Falta pagar', tono: 'aviso' });
    expect(etiquetaEstado(pedido([], { estado: 'CANCELADO', motivo_cancelacion: 'RECHAZADO_POR_COMERCIO' }))).toEqual({ texto: 'Rechazado · reembolsado', tono: 'peligro' });
    expect(etiquetaEstado(pedido([], { estado: 'CANCELADO', motivo_cancelacion: 'PAGO_VENCIDO' }))).toEqual({ texto: 'Cancelado', tono: 'neutro' });
  });
});

describe('juntarPaginas', () => {
  it('agrega la página nueva al final sin repetir ids', () => {
    const a = pedido([], { id: 'a' });
    const b = pedido([], { id: 'b' });
    const c = pedido([], { id: 'c' });

    expect(juntarPaginas([a, b], [b, c]).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});
