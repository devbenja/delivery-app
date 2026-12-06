// "Pedidos nuevos": el panel pregunta cada 5 s por avisos no leídos (polling) y suena si llega uno nuevo.
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { sonarAlerta } from '../src/alerta';
import { aviso, gatewayFalso, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

const seccion = () => within(screen.getByRole('region', { name: /Pedidos nuevos/ }));
const esperar5s = () => act(() => vi.advanceTimersByTimeAsync(5_000));

function iniciar() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(sonarAlerta).mockClear();
  const gw = gatewayFalso();
  sesionIniciada();
  return gw;
}

describe('Pedidos nuevos', () => {
  it('muestra los avisos no leídos con su contador, pidiendo GET /api/notificaciones?estado=no_leidas', async () => {
    const gw = iniciar();
    gw.estado.avisos.push(aviso('2 productos por $ 25,00. Entrega en Av. Corrientes 1234.'));
    render(<App />);

    expect(await seccion().findByText(/Entrega en Av. Corrientes 1234/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Pedidos nuevos/ })).toHaveAccessibleName('Pedidos nuevos (1)');
    expect(gw.llamadasA('GET', '/api/notificaciones?estado=no_leidas')).not.toHaveLength(0);
  });

  it('sin avisos dice que no hay pedidos nuevos y no suena', async () => {
    iniciar();
    render(<App />);

    expect(await seccion().findByText('No hay pedidos nuevos')).toBeInTheDocument();
    expect(sonarAlerta).not.toHaveBeenCalled();
  });

  it('vuelve a preguntar cada 5 segundos y suena cuando aparece un aviso nuevo', async () => {
    const gw = iniciar();
    render(<App />);
    await seccion().findByText('No hay pedidos nuevos');
    const antes = gw.llamadasA('GET', '/api/notificaciones').length;

    gw.estado.avisos.push(aviso('1 producto por $ 12,50. Entrega en Calle Falsa 123.'));
    await esperar5s();

    expect(await seccion().findByText(/Calle Falsa 123/)).toBeInTheDocument();
    expect(gw.llamadasA('GET', '/api/notificaciones').length).toBeGreaterThan(antes);
    expect(sonarAlerta).toHaveBeenCalledTimes(1);
  });

  it('no vuelve a sonar por un aviso que ya estaba en pantalla', async () => {
    const gw = iniciar();
    gw.estado.avisos.push(aviso('Pedido de siempre'));
    render(<App />);
    await seccion().findByText(/Pedido de siempre/);

    await esperar5s();
    await esperar5s();

    expect(sonarAlerta).toHaveBeenCalledTimes(1);
  });

  it('"Entendido" marca el aviso como leído con PUT y lo saca de la lista', async () => {
    const gw = iniciar();
    const a = aviso('Pedido para la mesa 4');
    gw.estado.avisos.push(a);
    render(<App />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.click(await seccion().findByRole('button', { name: 'Entendido' }));

    expect(await seccion().findByText('No hay pedidos nuevos')).toBeInTheDocument();
    expect(gw.llamadasA('PUT', `/api/notificaciones/${a.id}/leida`)).toHaveLength(1);
    expect(screen.getByRole('region', { name: /Pedidos nuevos/ })).toHaveAccessibleName('Pedidos nuevos (0)');
  });

  it('al salir deja de preguntar', async () => {
    const gw = iniciar();
    render(<App />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seccion().findByText('No hay pedidos nuevos');

    await user.click(screen.getByRole('button', { name: 'Salir' }));
    const antes = gw.llamadasA('GET', '/api/notificaciones').length;
    await esperar5s();

    expect(gw.llamadasA('GET', '/api/notificaciones')).toHaveLength(antes);
  });
});
