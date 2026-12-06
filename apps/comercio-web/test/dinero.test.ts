// Montos en córdobas (NIO) con el formato de Nicaragua: punto decimal y coma de miles.
import { formatearPrecio, parsearPrecio, precioEditable } from '../src/dinero';

describe('dinero (córdobas)', () => {
  it('formatea centavos como C$ con punto decimal y coma de miles', () => {
    expect(formatearPrecio(1250)).toBe('C$12.50');
    expect(formatearPrecio(145050)).toBe('C$1,450.50');
  });

  it('el valor para editar no lleva símbolo ni separador de miles', () => {
    expect(precioEditable(145050)).toBe('1450.50');
  });

  it('entiende punto decimal y coma de miles', () => {
    expect(parsearPrecio('13.75')).toBe(1375);
    expect(parsearPrecio('1,250.50')).toBe(125050);
    expect(parsearPrecio('1,250')).toBe(125000);
    expect(parsearPrecio('C$ 12.50')).toBe(1250);
    expect(parsearPrecio('C$12')).toBe(1200);
  });

  it('una coma seguida de 1 o 2 cifras al final se toma como decimal (por si alguien la usa)', () => {
    expect(parsearPrecio('13,75')).toBe(1375);
    expect(parsearPrecio('2,5')).toBe(250);
  });

  it('rechaza lo que no es un precio válido', () => {
    expect(parsearPrecio('gratis')).toBeUndefined();
    expect(parsearPrecio('0')).toBeUndefined();
    expect(parsearPrecio('1.234.5')).toBeUndefined();
    expect(parsearPrecio('12.345')).toBeUndefined();
  });
});
