// Entrar y salir de la torre de control. Solo con la llave ADMIN (RBAC).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { ADMIN, gatewayFalso, REFRESH, sesionIniciada } from './support/gateway-falso';

async function entrar(password = 'secreto-de-admin') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), ADMIN.email);
  await user.type(screen.getByLabelText('Contraseña'), password);
  await user.click(screen.getByRole('button', { name: 'Entrar' }));
  return user;
}

describe('sesión del panel de administración', () => {
  it('sin sesión muestra el login', () => {
    gatewayFalso();
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Torre de control' })).toBeInTheDocument();
  });

  it('login correcto: entra al panel y guarda la sesión en sessionStorage', async () => {
    const gw = gatewayFalso();
    render(<App />);

    await entrar();

    expect(await screen.findByText(ADMIN.nombre)).toBeInTheDocument();
    expect(gw.llamadasA('POST', '/api/auth/login')[0].body).toEqual({ email: ADMIN.email, password: 'secreto-de-admin' });
    expect(JSON.parse(sessionStorage.getItem('admin-web:sesion')!)).toMatchObject({ usuario: { id: ADMIN.id }, refreshToken: REFRESH });
  });

  it('contraseña incorrecta: avisa y no entra', async () => {
    gatewayFalso();
    render(<App />);
    await entrar('otra');
    expect(await screen.findByRole('alert')).toHaveTextContent('Email o contraseña incorrectos');
  });

  it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR'])('una cuenta %s no entra (otra llave), y su sesión se cierra en el servidor', async (rol) => {
    const gw = gatewayFalso({ rol });
    render(<App />);

    await entrar();

    expect(await screen.findByRole('alert')).toHaveTextContent('Este panel es solo para administradores');
    expect(sessionStorage.getItem('admin-web:sesion')).toBeNull();
    expect(gw.llamadasA('POST', '/api/auth/logout')[0].body).toEqual({ refresh_token: REFRESH });
  });

  it('una sesión guardada de otro rol no sirve: pide entrar', () => {
    gatewayFalso();
    sessionStorage.setItem('admin-web:sesion', JSON.stringify({ token: 't', refreshToken: REFRESH, venceEn: Date.now() + 60_000, usuario: { ...ADMIN, rol: 'COMERCIO' } }));
    render(<App />);
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('"Salir" cierra la sesión en el servidor y vuelve al login', async () => {
    const gw = gatewayFalso();
    sesionIniciada();
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Salir' }));

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(sessionStorage.getItem('admin-web:sesion')).toBeNull();
    expect(gw.estado.sesionCerrada).toBe(true);
  });

  it('si el access token venció (401), lo renueva una sola vez y sigue en el panel', async () => {
    const gw = gatewayFalso();
    gw.estado.tokenVencido = true;
    sesionIniciada();
    render(<App />);

    await vi.waitFor(() => expect(gw.llamadasA('GET', '/api/pedidos/metricas').at(-1)!.authorization).toBe('Bearer token-renovado-1'));
    expect(gw.llamadasA('POST', '/api/auth/refresh')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Entrar' })).not.toBeInTheDocument();
  });

  it('si la sesión se cerró en el servidor, vuelve al login con un aviso', async () => {
    const gw = gatewayFalso();
    gw.estado.tokenVencido = true;
    gw.estado.sesionCerrada = true;
    sesionIniciada();
    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Tu sesión venció');
  });

  it('"Cerrar sesión en todos los dispositivos" las cierra en el servidor', async () => {
    const gw = gatewayFalso();
    sesionIniciada();
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Tu cuenta' }));
    await user.click(screen.getByRole('menuitem', { name: 'Cerrar sesión en todos los dispositivos' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Cerraste la sesión en todos tus dispositivos');
    expect(gw.llamadasA('DELETE', '/api/usuarios/me/sesiones')).toHaveLength(1);
  });
});
