import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearApi, type DireccionGuardada } from '../src/api';
import { aBorrador, aDireccionDeEntrega, aGuardar, enManagua, errorDelBorrador, redondear } from '../src/direcciones';
import { leerMensajeDelMapa, mapaElegirHtml } from '../src/mapa-elegir-html';

const casa: DireccionGuardada = { id: 'd1', nombre: 'Casa', calle: 'Altamira', referencia: 'Portón verde', lat: 12.1205, lng: -86.256, predeterminada: true };

describe('direcciones', () => {
  it('el pedido se lleva una copia: sin id, nombre ni predeterminada, y sin referencia si está vacía', () => {
    expect(aDireccionDeEntrega(casa)).toEqual({ calle: 'Altamira', referencia: 'Portón verde', lat: 12.1205, lng: -86.256 });
    expect(aDireccionDeEntrega({ ...casa, referencia: null })).toEqual({ calle: 'Altamira', lat: 12.1205, lng: -86.256 });
  });

  it('el punto se redondea a 6 decimales (11 cm): la cotización y el pedido llevan el mismo número', () => {
    expect(redondear({ lat: 12.12051234567, lng: -86.25601234567 })).toEqual({ lat: 12.120512, lng: -86.256012 });
  });

  it('avisa si el punto queda lejos de Managua', () => {
    expect(enManagua(casa)).toBe(true);
    expect(enManagua({ lat: 12.4379, lng: -86.878 })).toBe(false); // León
  });

  it('pide punto, nombre y calle; la referencia es opcional', () => {
    const b = aBorrador(casa);
    expect(errorDelBorrador(b)).toBeNull();
    expect(errorDelBorrador({ ...b, referencia: '' })).toBeNull();
    expect(errorDelBorrador({ ...b, punto: null })).toMatch(/mapa/);
    expect(errorDelBorrador({ ...b, nombre: ' ' })).toMatch(/nombre/);
    expect(errorDelBorrador({ ...b, calle: ' ' })).toMatch(/barrio/);
  });

  it('lo que se manda al servidor va limpio y sin referencia vacía', () => {
    expect(aGuardar({ id: null, nombre: ' Casa ', calle: ' Altamira ', referencia: ' ', punto: { lat: 1, lng: 2 } })).toEqual({ nombre: 'Casa', calle: 'Altamira', lat: 1, lng: 2 });
  });
});

describe('mapa para elegir el punto', () => {
  it('entiende los mensajes del mapa e ignora cualquier otra cosa', () => {
    expect(leerMensajeDelMapa('{"tipo":"punto","lat":12.1,"lng":-86.2}')).toEqual({ tipo: 'punto', punto: { lat: 12.1, lng: -86.2 } });
    expect(leerMensajeDelMapa({ tipo: 'moviendo' })).toEqual({ tipo: 'moviendo' });
    for (const raro of ['no es json', null, 7, {}, { tipo: 'punto', lat: '12', lng: 1 }, { tipo: 'punto', lat: 91, lng: 1 }]) expect(leerMensajeDelMapa(raro)).toBeNull();
  });

  it('arranca en el punto pedido y conserva el crédito a OpenStreetMap', () => {
    const html = mapaElegirHtml({ lat: 12.5, lng: -86.5 });
    expect(html).toContain('center: [-86.5, 12.5]');
    expect(html).toContain('OpenStreetMap contributors');
  });
});

describe('api de direcciones', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('usa las rutas del contrato', async () => {
    const llamadas: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      llamadas.push(`${init.method} ${url}`);
      return init.method === 'DELETE' || url.endsWith('predeterminada') ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ direcciones: [casa] }), { status: 200 });
    }));
    const api = crearApi('t', '');
    expect(await api.direcciones()).toEqual([casa]);
    await api.guardarDireccion({ nombre: 'Casa', calle: 'x', lat: 1, lng: 2 });
    await api.cambiarDireccion('d1', { nombre: 'Casa', calle: 'x', lat: 1, lng: 2 });
    await api.elegirDireccion('d1');
    await api.borrarDireccion('d1');
    expect(llamadas).toEqual(['GET /usuarios/me/direcciones', 'POST /usuarios/me/direcciones', 'PUT /usuarios/me/direcciones/d1', 'PUT /usuarios/me/direcciones/d1/predeterminada', 'DELETE /usuarios/me/direcciones/d1']);
  });
});
