// Fase 18: qué versión de la foto se pide según dónde se muestra.
import { crearApi } from '../src/api';
import { fuenteDeFoto, porComercio } from '../src/fotos';

const FOTO = { url: 'http://localhost:9000/b/grande.webp', miniatura_url: 'http://localhost:9000/b/miniatura.webp' };

describe('fotos en la app del cliente', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('en listas (hasta 160 px) usa la miniatura; en portadas, la grande', () => {
    expect(fuenteDeFoto(FOTO, 44)).toBe(FOTO.miniatura_url);
    expect(fuenteDeFoto(FOTO, 160)).toBe(FOTO.miniatura_url);
    expect(fuenteDeFoto(FOTO, 400)).toBe(FOTO.url);
  });

  it('sin foto no hay fuente: se muestra el ícono', () => {
    expect(fuenteDeFoto(null, 44)).toBeNull();
    expect(fuenteDeFoto(undefined, 400)).toBeNull();
  });

  it('las fotos de los comercios se indexan por comercio', () => {
    const mapa = porComercio([{ comercio_id: 'c-1', foto: FOTO }]);

    expect(mapa.get('c-1')).toEqual(FOTO);
    expect(mapa.get('c-2')).toBeUndefined();
  });

  it('fotosDeComercios hace GET /comercios/fotos', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ comercios: [{ comercio_id: 'c-1', foto: FOTO }] }), { status: 200 }));
    vi.stubGlobal('fetch', f);

    expect(await crearApi('t', 'http://gw.test/api').fotosDeComercios()).toEqual([{ comercio_id: 'c-1', foto: FOTO }]);
    expect(f.mock.calls[0]).toEqual(['http://gw.test/api/comercios/fotos', expect.anything()]);
  });
});
