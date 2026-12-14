import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi, registrar } from '../src/api';
import { errorDelFormulario, textoErrorRegistro } from '../src/registro';

const bien = { nombre: 'Ana López', email: 'ana@example.com', password: 'una-clave-larga' };

describe('crear cuenta', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('revisa el formulario antes de llamar al servidor', () => {
    expect(errorDelFormulario(bien)).toBeNull();
    expect(errorDelFormulario({ ...bien, nombre: '   ' })).toMatch(/nombre/i);
    expect(errorDelFormulario({ ...bien, email: 'ana@' })).toMatch(/email/i);
    expect(errorDelFormulario({ ...bien, password: '1234567' })).toMatch(/8 caracteres/);
  });

  it('registra siempre como CLIENTE, con nombre y email sin espacios de más', async () => {
    const fetchFalso = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchFalso);
    await registrar({ ...bien, nombre: ' Ana López ', email: ' ana@example.com ' }, 'http://g/api');
    expect(fetchFalso.mock.calls[0][0]).toBe('http://g/api/auth/registro');
    expect(JSON.parse(String(fetchFalso.mock.calls[0][1].body))).toEqual({ ...bien, rol: 'CLIENTE' });
  });

  it('explica cada rechazo del servidor', () => {
    expect(textoErrorRegistro(new ErrorApi(409, 'x'))).toMatch(/ya hay una cuenta/i);
    expect(textoErrorRegistro(new ErrorApi(429, 'x'))).toMatch(/espera un minuto/i);
    expect(textoErrorRegistro(new ErrorApi(400, 'x'))).toMatch(/revisa/i);
    expect(textoErrorRegistro(new TypeError('red'))).toMatch(/conectar/i);
  });
});
