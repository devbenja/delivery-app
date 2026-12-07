// Fase 17: la lógica del buscador de la app del cliente (agrupar por comercio y llevar al producto).
import type { ProductoEncontrado } from '../src/api';
import { agruparPorComercio, debeBuscar, separarDestacado, textoABuscar } from '../src/busqueda';

const producto = (id: string, comercio_id: string, relevancia: number, extra: Partial<ProductoEncontrado> = {}): ProductoEncontrado => ({
  id,
  comercio_id,
  nombre: id,
  descripcion: null,
  precio_centavos: 8000,
  moneda: 'NIO',
  stock: 5,
  disponible: true,
  relevancia,
  ...extra,
});

const fritanga = { id: 'c-1', nombre: 'Fritanga Doña Tina' };
const fonda = { id: 'c-2', nombre: 'Fonda El Güegüense' };

describe('buscador de productos', () => {
  it('busca desde 2 letras, sin contar los espacios de los extremos', () => {
    expect(debeBuscar('')).toBe(false);
    expect(debeBuscar(' a ')).toBe(false);
    expect(debeBuscar('va')).toBe(true);
    expect(textoABuscar('  vigorón ')).toBe('vigorón');
  });

  it('no manda más de 80 letras (el límite del contrato)', () => {
    expect(textoABuscar('x'.repeat(100))).toHaveLength(80);
  });

  it('agrupa por comercio, con el comercio del mejor resultado primero y el orden de relevancia adentro', () => {
    const resultados = [producto('Nacatamal', 'c-2', 1), producto('Vigorón', 'c-1', 0.9), producto('Nacatamal de pollo', 'c-2', 0.7)];

    const grupos = agruparPorComercio(resultados, [fritanga, fonda]);

    expect(grupos.map((g) => g.comercio.nombre)).toEqual(['Fonda El Güegüense', 'Fritanga Doña Tina']);
    expect(grupos[0].productos.map((p) => p.nombre)).toEqual(['Nacatamal', 'Nacatamal de pollo']);
    expect(grupos[1].productos.map((p) => p.nombre)).toEqual(['Vigorón']);
  });

  it('deja afuera los productos de un comercio que no está en el directorio (no se le puede pedir)', () => {
    const grupos = agruparPorComercio([producto('Raro', 'c-desconocido', 1), producto('Vigorón', 'c-1', 0.5)], [fritanga]);

    expect(grupos).toHaveLength(1);
    expect(grupos[0].comercio).toEqual(fritanga);
  });

  it('sin resultados, sin grupos', () => {
    expect(agruparPorComercio([], [fritanga])).toEqual([]);
  });

  it('el producto elegido en la búsqueda se separa del resto del menú, para mostrarlo arriba', () => {
    const menu = [producto('A', 'c-1', 0), producto('B', 'c-1', 0), producto('C', 'c-1', 0)];

    expect(separarDestacado(menu, 'B')).toEqual({ destacado: menu[1], resto: [menu[0], menu[2]] });
    expect(separarDestacado(menu, undefined)).toEqual({ destacado: null, resto: menu });
    // Si ya no está en el menú (lo borraron después de buscar), se muestra el menú entero.
    expect(separarDestacado(menu, 'Z')).toEqual({ destacado: null, resto: menu });
  });
});
