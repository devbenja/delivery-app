import { avanzar } from '../src/simulador';

const distancia = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = (g: number) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

describe('avanzar (moto simulada)', () => {
  const obelisco = { lat: -34.6037, lng: -58.3816 };
  const congreso = { lat: -34.6096, lng: -58.3925 }; // ~1,2 km al suroeste

  it('avanza la cantidad de metros pedida, en dirección al destino', () => {
    const p = avanzar(obelisco, congreso, 100);

    expect(distancia(obelisco, p)).toBeCloseTo(100, -1);
    expect(distancia(p, congreso)).toBeCloseTo(distancia(obelisco, congreso) - 100, -1);
  });

  it('si el destino está más cerca que el paso, llega justo al destino', () => {
    expect(avanzar(obelisco, { lat: -34.6038, lng: -58.3816 }, 100)).toEqual({ lat: -34.6038, lng: -58.3816 });
  });

  it('paso a paso termina llegando', () => {
    let p = obelisco;
    for (let i = 0; i < 20; i++) p = avanzar(p, congreso, 100);

    expect(p).toEqual(congreso);
  });

  it('al llegar devuelve solo lat y lng aunque el destino traiga más datos (el contrato no acepta campos extra)', () => {
    const entrega = { lat: -34.6038, lng: -58.3816, calle: 'Av. Corrientes 1234' };

    expect(avanzar(obelisco, entrega, 100)).toStrictEqual({ lat: -34.6038, lng: -58.3816 });
  });
});
