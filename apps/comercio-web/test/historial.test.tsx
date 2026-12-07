// "Historial" (Fase 13): los pedidos terminados del comercio, paginados por cursor, y el resumen del día.
// Contrato: contracts/api/pedidos.openapi.yaml v0.5.0 (GET /pedidos y GET /pedidos/resumen).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { gatewayFalso, pedido, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

const historial = () => within(screen.getByRole('region', { name: 'Historial' }));
const filas = () => historial().queryAllByRole('row').slice(1); // sin el encabezado
const indicador = (nombre: string) => within(historial().getByRole('article', { name: nombre }));

function iniciar() {
  const gw = gatewayFalso();
  sesionIniciada();
  return { gw, user: userEvent.setup() };
}

describe('Historial', () => {
  it('muestra los terminados del más nuevo al más viejo, con total y estado, y el resumen del día', async () => {
    const { gw } = iniciar();
    gw.estado.pedidos.push(
      pedido([['Vigorón', 1, 15000]], { estado: 'ENTREGADO', haceMin: 90 }),
      pedido([['Nacatamal', 2, 15000]], { estado: 'ENTREGADO', haceMin: 30 }),
      pedido([['Pizza', 1, 25000]], { estado: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO', haceMin: 10 }),
      pedido([['Tiste', 1, 4000]], { estado: 'EN_PREPARACION', haceMin: 5 }),
    );
    render(<App />);

    expect(await historial().findByText('2× Nacatamal')).toBeInTheDocument();
    expect(filas().map((f) => within(f).getAllByRole('cell')[1].textContent)).toEqual(['1× Pizza', '2× Nacatamal', '1× Vigorón']);
    expect(within(filas()[1]).getByText('C$300.00')).toBeInTheDocument();
    expect(within(filas()[1]).getByText('Entregado')).toBeInTheDocument();
    expect(within(filas()[0]).getByText('Rechazado')).toBeInTheDocument();
    // El que todavía está en la cocina va en "Pedidos en curso", no en el historial.
    expect(historial().queryByText('1× Tiste')).not.toBeInTheDocument();

    expect(await indicador('Vendido hoy').findByText('C$450.00')).toBeInTheDocument();
    expect(indicador('Entregados hoy').getByText('2')).toBeInTheDocument();
    expect(indicador('Rechazados hoy').getByText('1')).toBeInTheDocument();
  });

  it('"Cargar más" pide la página siguiente con el cursor y desaparece cuando no hay más', async () => {
    const { gw, user } = iniciar();
    for (let i = 1; i <= 12; i++) gw.estado.pedidos.push(pedido([[`Plato ${i}`, 1, 1000]], { estado: 'ENTREGADO', haceMin: 100 - i }));
    render(<App />);

    await historial().findByText('1× Plato 12');
    expect(filas()).toHaveLength(10);

    await user.click(historial().getByRole('button', { name: 'Cargar más' }));

    expect(await historial().findByText('1× Plato 1')).toBeInTheDocument();
    expect(filas()).toHaveLength(12);
    expect(historial().queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    const pedidas = gw.llamadasA('GET', '/api/pedidos?');
    expect(pedidas.at(-1)!.url).toMatch(/[?&]cursor=/);
  });

  it('los filtros piden otra vez desde el principio: "Rechazados" manda estado=CANCELADO', async () => {
    const { gw, user } = iniciar();
    gw.estado.pedidos.push(
      pedido([['Vigorón', 1, 15000]], { estado: 'ENTREGADO' }),
      pedido([['Pizza', 1, 25000]], { estado: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO' }),
    );
    render(<App />);
    await historial().findByText('1× Vigorón');

    await user.click(historial().getByRole('tab', { name: 'Rechazados' }));

    expect(await historial().findByText('1× Pizza')).toBeInTheDocument();
    expect(historial().queryByText('1× Vigorón')).not.toBeInTheDocument();
    const ultima = new URL(gw.llamadasA('GET', '/api/pedidos?').at(-1)!.url, 'http://x');
    expect(ultima.searchParams.get('estado')).toBe('CANCELADO');
    expect(ultima.searchParams.get('cursor')).toBeNull();
  });

  it('sin pedidos terminados lo dice', async () => {
    iniciar();
    render(<App />);

    expect(await historial().findByText('Todavía no hay pedidos terminados')).toBeInTheDocument();
  });

  it('al rechazar un pedido desde el tablero, el historial y el resumen se actualizan solos', async () => {
    const { gw, user } = iniciar();
    const p = pedido([['Quesillo', 1, 9000]]);
    gw.estado.pedidos.push(p);
    render(<App />);
    await historial().findByText('Todavía no hay pedidos terminados');

    await user.click(await screen.findByRole('button', { name: `Rechazar pedido #${p.id.slice(0, 8)}` }));
    await user.click(screen.getByRole('button', { name: 'Sí, rechazar' }));

    expect(await historial().findByText('1× Quesillo')).toBeInTheDocument();
    expect(await indicador('Rechazados hoy').findByText('1')).toBeInTheDocument();
  });
});
