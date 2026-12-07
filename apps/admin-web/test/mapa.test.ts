// La página del mapa de repartidores: MapLibre fijado con su huella (SRI) y datos solo por postMessage.
import { aPuntos, mapaHtml } from '../src/mapa-html';

describe('mapa de repartidores', () => {
  it('carga MapLibre de una versión fija con integridad (SRI) y no lleva ningún token', () => {
    const html = mapaHtml();
    expect(html).toMatch(/maplibre-gl@\d+\.\d+\.\d+/);
    expect(html).toMatch(/integrity="sha384-[A-Za-z0-9+/=]+"/);
    expect(html).toMatch(/"integrity":\{"[^"]+maplibre-gl\.mjs":"sha384-/);
    expect(html).not.toMatch(/Bearer|token/i);
  });

  it('pone el título con textContent/title, nunca innerHTML', () => {
    expect(mapaHtml()).not.toContain('innerHTML');
  });

  it('cada repartidor es un punto: libre u ocupado', () => {
    const puntos = aPuntos([
      { repartidor_id: '12345678-aaaa-4aaa-8aaa-aaaaaaaaaaaa', lat: 12.1, lng: -86.2, actualizado_en: '2026-12-07T15:00:00Z', ocupado: true, pedido_id: null },
    ]);
    expect(puntos).toEqual([{ id: '12345678-aaaa-4aaa-8aaa-aaaaaaaaaaaa', lat: 12.1, lng: -86.2, ocupado: true, titulo: 'Repartidor 12345678 · con un pedido' }]);
  });
});
