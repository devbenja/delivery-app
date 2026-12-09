// Fase 21: el reporte del libro contable y las reversas (docs/adr/017-libro-contable.md).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { asiento, gatewayFalso, nuevoId, sesionIniciada } from './support/gateway-falso';

const REPARTIDOR = nuevoId();

async function abrirPanel(prepara?: (gw: ReturnType<typeof gatewayFalso>) => void) {
  const gw = gatewayFalso();
  prepara?.(gw);
  sesionIniciada();
  render(<App />);
  const seccion = await screen.findByRole('region', { name: 'Ganancias de los repartidores' });
  return { gw, seccion, user: userEvent.setup() };
}

const conMovimiento = (gw: ReturnType<typeof gatewayFalso>) => {
  const a = asiento(REPARTIDOR);
  gw.estado.reporte = {
    ...gw.estado.reporte,
    totales: { envios_centavos: 3000, comisiones_centavos: 600, propinas_centavos: 4000, a_repartidores_centavos: 6400 },
    repartidores: [{ repartidor_id: REPARTIDOR, entregas: 1, envios_centavos: 2400, propinas_centavos: 4000, total_centavos: 6400 }],
    asientos: [asiento(REPARTIDOR, { tipo: 'PROPINA', envio: 4000 }), a],
  };
  return a;
};

describe('ganancias de los repartidores (Fase 21)', () => {
  it('muestra si el libro cuadra, los totales y lo de cada repartidor', async () => {
    const { seccion } = await abrirPanel(conMovimiento);

    expect(await within(seccion).findByText(/El libro cuadra/)).toBeInTheDocument();
    const totales = within(seccion).getAllByRole('definition').map((d) => d.textContent);
    expect(totales).toEqual(['C$30.00', 'C$6.00', 'C$40.00', 'C$64.00']);
    const fila = within(seccion).getByRole('row', { name: new RegExp(REPARTIDOR.slice(0, 8)) });
    expect(fila).toHaveTextContent('C$24.00');
    expect(fila).toHaveTextContent('C$40.00');
    expect(fila).toHaveTextContent('C$64.00');
  });

  it('si no cuadra, lo dice como alerta', async () => {
    const { seccion } = await abrirPanel((gw) => (gw.estado.reporte = { ...gw.estado.reporte, cuadra: false }));
    expect(await within(seccion).findByRole('alert')).toHaveTextContent('El libro no cuadra');
  });

  it('elegir el período pide ese período', async () => {
    const { gw, seccion, user } = await abrirPanel();
    await within(seccion).findByText(/El libro cuadra/);

    await user.clear(within(seccion).getByLabelText('Desde'));
    await user.type(within(seccion).getByLabelText('Desde'), '2026-12-01');
    await user.click(within(seccion).getByRole('button', { name: 'Ver período' }));

    await vi.waitFor(() => expect(gw.llamadasA('GET', '/api/ganancias/reporte').at(-1)!.url).toContain('desde=2026-12-01'));
  });

  it('revertir un asiento pide el motivo, anota la reversa y la muestra; el original queda marcado', async () => {
    const { gw, seccion, user } = await abrirPanel(conMovimiento);
    const original = gw.estado.reporte.asientos[1];

    const filas = await within(seccion).findAllByRole('listitem', { name: /Asiento/ });
    await user.click(within(filas[1]).getByRole('button', { name: 'Revertir' }));
    const dialogo = await screen.findByRole('dialog', { name: /Revertir/ });
    await user.type(within(dialogo).getByLabelText('Motivo'), 'El cliente no recibió el pedido');
    await user.click(within(dialogo).getByRole('button', { name: 'Anotar la reversa' }));

    await vi.waitFor(() => expect(gw.llamadasA('POST', `/api/ganancias/asientos/${original.id}/reversa`)).toHaveLength(1));
    expect(gw.llamadasA('POST', '/api/ganancias/asientos/')[0].body).toEqual({ motivo: 'El cliente no recibió el pedido' });
    const nuevas = await within(seccion).findAllByRole('listitem', { name: /Asiento/ });
    expect(nuevas).toHaveLength(3);
    expect(nuevas[0]).toHaveTextContent('Reversa');
    expect(within(nuevas[2]).queryByRole('button', { name: 'Revertir' })).toBeNull();
    expect(nuevas[2]).toHaveTextContent('Revertido');
  });

  it('el motivo corto no se manda; un 409 muestra el problema', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => {
      conMovimiento(g);
      g.estado.yaRevertido = true;
    });
    const [fila] = await within(seccion).findAllByRole('listitem', { name: /Asiento/ });
    await user.click(within(fila).getByRole('button', { name: 'Revertir' }));
    const dialogo = await screen.findByRole('dialog', { name: /Revertir/ });

    await user.type(within(dialogo).getByLabelText('Motivo'), 'no');
    expect(within(dialogo).getByRole('button', { name: 'Anotar la reversa' })).toBeDisabled();

    await user.type(within(dialogo).getByLabelText('Motivo'), ' sirve así');
    await user.click(within(dialogo).getByRole('button', { name: 'Anotar la reversa' }));
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('ya se revirtió');
    expect(gw.llamadasA('POST', '/api/ganancias/asientos/')).toHaveLength(1);
  });
});
