// Entrar y salir del panel. El panel solo habla con el gateway (aquí, uno falso).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { COMERCIO, gatewayFalso, sesionIniciada } from './support/gateway-falso';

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
    expect(JSON.parse(sessionStorage.getItem('comercio-web:sesion')!)).toMatchObject({ usuario: { id: COMERCIO.id } });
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

  it('con sesión guardada entra directo, y "Salir" la borra', async () => {
    gatewayFalso();
    sesionIniciada();
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Salir' }));

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
  });

  it('si el token venció (401), vuelve al login con un aviso', async () => {
    const gw = gatewayFalso();
    gw.estado.tokenVencido = true;
    sesionIniciada();
    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Tu sesión venció');
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(sessionStorage.getItem('comercio-web:sesion')).toBeNull();
  });
});
