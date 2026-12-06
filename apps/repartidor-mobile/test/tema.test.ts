// Las dos apps de Expo tienen su propia copia de los tokens (docs/diseno.md). Este test avisa si se separan.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sinPrimeraLinea = (archivo: string) => readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');

describe('tokens de diseño', () => {
  it('son los mismos en la app del repartidor y en la del cliente', () => {
    const propio = sinPrimeraLinea(path.resolve(__dirname, '../src/tema.ts'));
    const cliente = sinPrimeraLinea(path.resolve(__dirname, '../../cliente-mobile/src/tema.ts'));
    expect(propio).toBe(cliente);
  });
});
