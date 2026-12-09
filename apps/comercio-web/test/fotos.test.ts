// Fase 18: preparar y subir una foto desde el panel. El archivo se achica en el navegador (grande y miniatura)
// y se sube DIRECTO al almacenamiento con el pase de catálogo: nunca pasa por el gateway.
import { crearApi } from '../src/api';
import { LIMITES, medidas, prepararFoto, subirFoto, validarArchivo, type Codificar } from '../src/fotos';

const archivo = (tipo: string, bytes: number, nombre = 'foto') => new File([new Uint8Array(bytes)], nombre, { type: tipo });
const blob = (tipo: string, bytes: number) => new Blob([new Uint8Array(bytes)], { type: tipo });

describe('validar el archivo elegido', () => {
  it('acepta JPEG, PNG y WebP de hasta 10 MB', () => {
    for (const tipo of ['image/jpeg', 'image/png', 'image/webp']) expect(validarArchivo(archivo(tipo, 1000))).toBeNull();
  });

  it('rechaza otros tipos y los archivos de más de 10 MB, con un mensaje para el comercio', () => {
    expect(validarArchivo(archivo('application/pdf', 10))).toMatch(/JPG, PNG o WebP/);
    expect(validarArchivo(archivo('image/gif', 10))).toMatch(/JPG, PNG o WebP/);
    expect(validarArchivo(archivo('image/jpeg', 10 * 1024 * 1024 + 1))).toMatch(/10 MB/);
  });
});

describe('medidas de las versiones', () => {
  it('achica el lado mayor al máximo y conserva la proporción', () => {
    expect(medidas(4000, 3000, 1200)).toEqual({ ancho: 1200, alto: 900 });
    expect(medidas(3000, 4000, 320)).toEqual({ ancho: 240, alto: 320 });
  });

  it('nunca agranda una foto chica', () => {
    expect(medidas(800, 600, 1200)).toEqual({ ancho: 800, alto: 600 });
  });
});

describe('preparar las dos versiones', () => {
  it('hace la grande (1200 px) y la miniatura (320 px) en WebP', async () => {
    const codificar = vi.fn<Codificar>(async (_f, maximo) => blob('image/webp', maximo === 1200 ? 90_000 : 9_000));

    const foto = await prepararFoto(archivo('image/jpeg', 3_000_000), codificar);

    expect(foto.tipo).toBe('image/webp');
    expect(foto.grande.size).toBe(90_000);
    expect(foto.miniatura.size).toBe(9_000);
    expect(codificar.mock.calls.map(([, maximo, tipo]) => [maximo, tipo])).toEqual([
      [1200, 'image/webp'],
      [320, 'image/webp'],
    ]);
  });

  it('si el navegador no sabe hacer WebP, usa JPEG en las dos', async () => {
    const codificar = vi.fn<Codificar>(async (_f, maximo, tipo) => blob(tipo === 'image/webp' ? 'image/png' : 'image/jpeg', maximo === 1200 ? 100 : 10));

    const foto = await prepararFoto(archivo('image/png', 1000), codificar);

    expect(foto.tipo).toBe('image/jpeg');
    expect(foto.grande.type).toBe('image/jpeg');
    expect(foto.miniatura.type).toBe('image/jpeg');
  });

  it('si queda más pesada que el límite, baja la calidad hasta que entra', async () => {
    const codificar = vi.fn<Codificar>(async (_f, maximo, tipo, calidad) =>
      blob(tipo, maximo === 1200 ? (calidad > 0.5 ? LIMITES.grande + 1 : LIMITES.grande) : 1000),
    );

    const foto = await prepararFoto(archivo('image/jpeg', 5_000_000), codificar);

    expect(foto.grande.size).toBe(LIMITES.grande);
  });

  it('si ni con la calidad más baja entra, avisa', async () => {
    const codificar: Codificar = async (_f, _m, tipo) => blob(tipo, LIMITES.grande + 1);

    await expect(prepararFoto(archivo('image/jpeg', 5_000_000), codificar)).rejects.toThrow(/demasiado pesada/);
  });
});

describe('subir', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pide el pase, sube las dos DIRECTO al almacenamiento (sin token) y confirma', async () => {
    const pase = {
      subida_id: 'sub-1',
      vence_en: '2026-12-09T10:05:00Z',
      confirmar_antes_de: '2026-12-09T10:10:00Z',
      grande: { url: 'http://bodega.test/b/grande.webp?X-Amz-Signature=a', cabeceras: { 'content-type': 'image/webp', 'cache-control': 'public' } },
      miniatura: { url: 'http://bodega.test/b/miniatura.webp?X-Amz-Signature=b', cabeceras: { 'content-type': 'image/webp', 'cache-control': 'public' } },
    };
    const llamadas: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        llamadas.push({ url, init });
        if (url.endsWith('/foto/subida')) return new Response(JSON.stringify(pase), { status: 201 });
        if (url.startsWith('http://bodega.test')) return new Response(null, { status: 200 });
        return new Response(JSON.stringify({ id: 'p-1', foto: { url: 'u', miniatura_url: 'm' } }), { status: 200 });
      }),
    );
    const codificar: Codificar = async (_f, maximo, tipo) => blob(tipo, maximo === 1200 ? 500 : 50);

    await subirFoto(crearApi('t'), { producto: 'p-1' }, archivo('image/jpeg', 1000), codificar);

    expect(llamadas.map((l) => `${l.init.method} ${l.url.split('?')[0]}`)).toEqual([
      'POST /api/productos/p-1/foto/subida',
      'PUT http://bodega.test/b/grande.webp',
      'PUT http://bodega.test/b/miniatura.webp',
      'PUT /api/productos/p-1/foto',
    ]);
    expect(JSON.parse(String(llamadas[0].init.body))).toEqual({ tipo: 'image/webp', bytes_grande: 500, bytes_miniatura: 50 });
    // Al almacenamiento va el archivo con las cabeceras del pase, y NUNCA el token del comercio.
    const subida = new Headers(llamadas[1].init.headers);
    expect(subida.get('authorization')).toBeNull();
    expect(subida.get('content-type')).toBe('image/webp');
    expect((llamadas[1].init.body as Blob).size).toBe(500);
    expect(JSON.parse(String(llamadas[3].init.body))).toEqual({ subida_id: 'sub-1' });
  });

  it('la foto del local usa las rutas de /api/comercios/me/foto', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url.split('?')[0]);
        if (url.endsWith('/subida'))
          return new Response(JSON.stringify({ subida_id: 's', grande: { url: 'http://b/g', cabeceras: {} }, miniatura: { url: 'http://b/m', cabeceras: {} } }), { status: 201 });
        return new Response('{}', { status: 200 });
      }),
    );

    await subirFoto(crearApi('t'), { comercio: true }, archivo('image/jpeg', 10), async (_f, _m, tipo) => blob(tipo, 5));

    expect(urls).toEqual(['/api/comercios/me/foto/subida', 'http://b/g', 'http://b/m', '/api/comercios/me/foto']);
  });

  it('si el almacenamiento rechaza la subida, avisa y no confirma', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.endsWith('/subida'))
          return new Response(JSON.stringify({ subida_id: 's', grande: { url: 'http://b/g', cabeceras: {} }, miniatura: { url: 'http://b/m', cabeceras: {} } }), { status: 201 });
        return new Response('<Error/>', { status: 403 });
      }),
    );

    await expect(subirFoto(crearApi('t'), { comercio: true }, archivo('image/jpeg', 10), async (_f, _m, tipo) => blob(tipo, 5))).rejects.toThrow(/No se pudo subir/);
    expect(urls.some((u) => u === '/api/comercios/me/foto')).toBe(false);
  });

  it('un archivo inválido no llega a pedir el pase', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);

    await expect(subirFoto(crearApi('t'), { comercio: true }, archivo('application/pdf', 10))).rejects.toThrow(/JPG, PNG o WebP/);
    expect(f).not.toHaveBeenCalled();
  });
});
