// "Pedidos en curso" (Fase 11): el tablero donde el comercio acepta, rechaza y marca listo cada pedido pagado.
// Contrato: contracts/api/pedidos.openapi.yaml v0.4.0 (GET /pedidos/activos y las acciones del comercio).
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { gatewayFalso, pedido, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

const tablero = () => within(screen.getByRole('region', { name: 'Pedidos en curso' }));
const columna = (nombre: RegExp) => within(screen.getByRole('list', { name: nombre }));
const esperar5s = () => act(() => vi.advanceTimersByTimeAsync(5_000));

function iniciar() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const gw = gatewayFalso();
  sesionIniciada();
  return { gw, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
}

describe('Pedidos en curso', () => {
  it('agrupa los pedidos por etapa, con lo que hay que preparar, el total y la dirección', async () => {
    const { gw } = iniciar();
    const nuevo = pedido([['Nacatamal', 2, 12000], ['Tiste', 1, 4000]], { notas: 'Sin chile' });
    const cocinando = { ...pedido([['Vigorón', 1, 12000]]), estado: 'EN_PREPARACION' as const };
    gw.estado.pedidos.push(nuevo, cocinando);
    render(<App />);

    const nuevos = columna(/^Nuevos/);
    expect(await nuevos.findByText('2× Nacatamal')).toBeInTheDocument();
    expect(nuevos.getByText('1× Tiste')).toBeInTheDocument();
    expect(nuevos.getByText('C$280.00')).toBeInTheDocument();
    expect(nuevos.getByText(/Altamira, de la Vicky/)).toBeInTheDocument();
    expect(nuevos.getByText(/Sin chile/)).toBeInTheDocument();
    expect(columna(/^En preparación/).getByText('1× Vigorón')).toBeInTheDocument();
    expect(gw.llamadasA('GET', '/api/pedidos/activos')).not.toHaveLength(0);
  });

  it('"Aceptar" lo pasa a En preparación y "Listo para retirar" a la columna de listos', async () => {
    const { gw, user } = iniciar();
    const p = pedido([['Quesillo', 1, 9000]]);
    gw.estado.pedidos.push(p);
    render(<App />);

    await user.click(await columna(/^Nuevos/).findByRole('button', { name: `Aceptar pedido #${p.id.slice(0, 8)}` }));
    expect(await columna(/^En preparación/).findByText('1× Quesillo')).toBeInTheDocument();
    expect(gw.llamadasA('POST', `/api/pedidos/${p.id}/aceptar`)).toHaveLength(1);

    await user.click(columna(/^En preparación/).getByRole('button', { name: `Marcar listo el pedido #${p.id.slice(0, 8)}` }));
    expect(await columna(/^Listos/).findByText('1× Quesillo')).toBeInTheDocument();
    expect(columna(/^Listos/).getByText('Esperando al repartidor')).toBeInTheDocument();
    expect(gw.llamadasA('POST', `/api/pedidos/${p.id}/listo`)).toHaveLength(1);
  });

  it('"Rechazar" pide confirmación, avisa que se devuelve el dinero y saca el pedido del tablero', async () => {
    const { gw, user } = iniciar();
    const p = pedido([['Pizza', 1, 25000]]);
    gw.estado.pedidos.push(p);
    render(<App />);

    await user.click(await columna(/^Nuevos/).findByRole('button', { name: `Rechazar pedido #${p.id.slice(0, 8)}` }));
    expect(gw.llamadasA('POST', `/api/pedidos/${p.id}/rechazar`)).toHaveLength(0);
    expect(tablero().getByText(/se le devuelve el dinero/)).toBeInTheDocument();

    await user.click(tablero().getByRole('button', { name: 'Sí, rechazar' }));

    expect(await tablero().findByText('No hay pedidos en curso')).toBeInTheDocument();
    expect(gw.llamadasA('POST', `/api/pedidos/${p.id}/rechazar`)).toHaveLength(1);
  });

  it('"Volver" cancela el rechazo sin llamar a nadie', async () => {
    const { gw, user } = iniciar();
    const p = pedido([['Pizza', 1, 25000]]);
    gw.estado.pedidos.push(p);
    render(<App />);

    await user.click(await columna(/^Nuevos/).findByRole('button', { name: `Rechazar pedido #${p.id.slice(0, 8)}` }));
    await user.click(tablero().getByRole('button', { name: 'Volver' }));

    expect(columna(/^Nuevos/).getByRole('button', { name: `Aceptar pedido #${p.id.slice(0, 8)}` })).toBeInTheDocument();
    expect(gw.llamadasA('POST', `/api/pedidos/${p.id}/rechazar`)).toHaveLength(0);
  });

  it('si el paso ya no vale (409), lo explica y vuelve a mostrar el estado real', async () => {
    const { gw, user } = iniciar();
    const p = pedido([['Tres leches', 1, 8000]]);
    gw.estado.pedidos.push(p);
    render(<App />);
    const aceptar = await columna(/^Nuevos/).findByRole('button', { name: `Aceptar pedido #${p.id.slice(0, 8)}` });
    // Mientras tanto, desde otra pestaña, ya lo aceptaron y lo marcaron listo.
    p.estado = 'LISTO_PARA_RETIRO';

    await user.click(aceptar);

    expect(await tablero().findByRole('status')).toHaveTextContent(/está LISTO_PARA_RETIRO/);
    expect(await columna(/^Listos/).findByText('1× Tres leches')).toBeInTheDocument();
  });

  it('se actualiza solo cada 5 segundos: un pedido que retiró el repartidor pasa a En camino', async () => {
    const { gw } = iniciar();
    const p = { ...pedido([['Gallo pinto', 1, 7000]]), estado: 'LISTO_PARA_RETIRO' as const };
    gw.estado.pedidos.push(p);
    render(<App />);
    await columna(/^Listos/).findByText('1× Gallo pinto');

    (p as { estado: string }).estado = 'EN_CAMINO';
    await esperar5s();

    expect(await columna(/^En camino/).findByText('1× Gallo pinto')).toBeInTheDocument();
  });

  it('sin pedidos lo dice; con pedidos nuevos, el indicador "Por atender" los cuenta', async () => {
    const { gw } = iniciar();
    render(<App />);
    expect(await tablero().findByText('No hay pedidos en curso')).toBeInTheDocument();

    gw.estado.pedidos.push(pedido([['Pizza', 1, 25000]]), pedido([['Tiste', 2, 4000]]));
    await esperar5s();

    await vi.waitFor(() => expect(within(screen.getByRole('article', { name: 'Por atender' })).getByText('2')).toBeInTheDocument());
  });
});
