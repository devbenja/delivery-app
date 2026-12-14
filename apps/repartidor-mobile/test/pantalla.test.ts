// La estructura de pantalla (márgenes del sistema, pestañas, "atrás") se copia en las dos apps de Expo, igual que
// los tokens. Este test avisa si las copias se separan o si alguien vuelve a dibujar debajo de la barra de estado.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const leer = (ruta: string) => readFileSync(path.resolve(__dirname, ruta), 'utf8').replace(/\r\n/g, '\n');

describe('estructura de pantalla', () => {
  it('es la misma en las dos apps', () => {
    const sinPrimeraLinea = (t: string) => t.split('\n').slice(1).join('\n');
    expect(sinPrimeraLinea(leer('../src/pantalla.tsx'))).toBe(sinPrimeraLinea(leer('../../cliente-mobile/src/pantalla.tsx')));
  });

  it('las dos apps reservan el espacio de las barras del sistema', () => {
    for (const app of ['../App.tsx', '../../cliente-mobile/App.tsx']) expect(leer(app)).toContain('<Raiz');
    expect(leer('../src/pantalla.tsx')).toContain('useSafeAreaInsets');
  });
});
