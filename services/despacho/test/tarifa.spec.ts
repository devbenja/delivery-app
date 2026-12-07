// La tarifa de envío (contracts/api/despacho.openapi.yaml v0.4.0, "Cotización de envío"):
// C$30 hasta 2 km, C$10 más por cada km (o fracción) después, y nada más allá de 15 km.
import { tarifaEnvio } from '../src/despacho/cotizacion';

describe('tarifa de envío por distancia de ruta', () => {
  it.each([
    [0, 3000],
    [1_500, 3000],
    [2_000, 3000],
    [2_001, 4000], // un metro más ya es otro km empezado
    [3_000, 4000],
    [4_300, 6000], // el ejemplo del contrato: 30 + 3 × 10
    [15_000, 16_000],
  ])('%i m de ruta → %i centavos', (distanciaM, centavos) => {
    expect(tarifaEnvio(distanciaM)).toBe(centavos);
  });

  it('más de 15 km de ruta está fuera de cobertura: no hay precio', () => {
    expect(tarifaEnvio(15_001)).toBeNull();
  });
});
