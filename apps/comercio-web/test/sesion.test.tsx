// Entrar y salir del panel. El panel solo habla con el gateway (aquí, uno falso).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { COMERCIO, gatewayFalso, REFRESH, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

async function entrar(password = 'secreto123') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), COMERCIO.email);
  await user.type(screen.getByLabelText('Contraseña'), password);
  await user.click(screen.getByRole('button', { name: 'Entrar' }));
  return user;
}

describe('sesión', () => {
  it('sin sesión muestra el login', () => {
    gatewayFalso();
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Panel del comercio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('login correcto: llama a POST /api/auth/login, entra al panel y guarda la sesión en sessionStorage', async () => {
    const gw = gatewayFalso();
    render(<App />);

    await entrar();

    expect(await screen.findByText(COMERCIO.nombre)).toBeInTheDocument();
    expect(gw.llamadasA('POST', '/api/auth/login')[0].body).toEqual({ email: COMERCIO.email, password: 'secreto123' });
    expect(JSON.parse(sessionStorage.getItem('comercio-web:sesion')!)).toMatchObject({ usuario: { id: COMERCIO.id }, refreshToken: REFRESH });
  });

  it('contraseña incorrecta: avisa y no entra', async () => {
    gatewayFalso();
    render(<App />);

    await entrar('otra');

    expect(await screen.findByRole('alert')).toHaveTextContent('Email o contraseña incorrectos');
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
  });

  it('una cuenta que no es de comercio no puede entrar al panel', async () => {
    gatewayFalso({ rol: 'CLIENTE' });
    render(<App />);

    await entrar();

    expect(await screen.findByRole('alert')).toHaveTextContent('Este panel es solo para comercios');
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
  });

  it('con sesión guardada entra directo, y "Salir" la cierra en el servidor y la borra', async () => {
    const gw = gatewayFalso();
    sesionIniciada();
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Salir' }));

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
    expect(gw.llamadasA('POST', '/api/auth/logout')[0].body).toEqual({ refresh_token: REFRESH });
    expect(gw.estado.sesionCerrada).toBe(true);
  });

  it('una sesión guardada por una versión anterior (sin refresh token) pide entrar de nuevo', () => {
    gatewayFalso();
    sessionStorage.setItem('comercio-web:sesion', JSON.stringify({ token: 'viejo', usuario: COMERCIO }));
    render(<App />);

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
  });

  describe('renovación (la pulsera de 15 minutos)', () => {
    it('si el access token venció (401), lo renueva solo, repite la llamada y sigue en el panel', async () => {
      const gw = gatewayFalso();
      gw.estado.tokenVencido = true;
      sesionIniciada();
      render(<App />);

      expect(await screen.findByRole('heading', { name: 'Horario de atención' })).toBeInTheDocument();
      await vi.waitFor(() => expect(gw.llamadasA('GET', '/api/comercios/me/horario').at(-1)!.authorization).toBe('Bearer token-renovado-1'));
      expect(gw.llamadasA('POST', '/api/auth/refresh')[0].body).toEqual({ refresh_token: REFRESH });
      expect(screen.queryByRole('button', { name: 'Entrar' })).not.toBeInTheDocument();
      // El refresh token nuevo queda guardado: el viejo ya está gastado.
      expect(JSON.parse(sessionStorage.getItem('comercio-web:sesion')!).refreshToken).toBe(gw.estado.refreshVigente);
    });

    it('aunque fallen varias llamadas a la vez, renueva una sola vez (renovar dos veces con el mismo token cerraría la sesión)', async () => {
      const gw = gatewayFalso();
      gw.estado.tokenVencido = true;
      sesionIniciada();
      render(<App />);

      await screen.findByRole('heading', { name: 'Horario de atención' });
      await vi.waitFor(() => expect(gw.llamadasA('GET', '/api/pedidos/resumen').at(-1)!.authorization).toBe('Bearer token-renovado-1'));
      expect(gw.llamadasA('POST', '/api/auth/refresh')).toHaveLength(1);
    });

    it('si el access token está por vencer, lo renueva antes de llamar (sin esperar el 401)', async () => {
      const gw = gatewayFalso();
      sesionIniciada({ venceEn: Date.now() + 10_000 });
      render(<App />);

      await screen.findByRole('heading', { name: 'Horario de atención' });
      await vi.waitFor(() => expect(gw.llamadasA('POST', '/api/auth/refresh')).toHaveLength(1));
      const conToken = gw.estado.llamadas.filter((l) => l.authorization);
      expect(conToken.every((l) => l.authorization === 'Bearer token-renovado-1')).toBe(true);
    });

    it('si la sesión se cerró en el servidor, vuelve al login con un aviso', async () => {
      const gw = gatewayFalso();
      gw.estado.tokenVencido = true;
      gw.estado.sesionCerrada = true;
      sesionIniciada();
      render(<App />);

      expect(await screen.findByRole('alert')).toHaveTextContent('Tu sesión venció');
      expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
      expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
    });
  });

  it('"Cerrar sesión en todos los dispositivos" cierra todas en el servidor y vuelve al login', async () => {
    const gw = gatewayFalso();
    sesionIniciada();
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Tu cuenta' }));
    await user.click(screen.getByRole('menuitem', { name: 'Cerrar sesión en todos los dispositivos' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Cerraste la sesión en todos tus dispositivos');
    expect(gw.llamadasA('DELETE', '/api/usuarios/me/sesiones')[0].authorization).toBe('Bearer token-de-prueba');
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
  });
});
