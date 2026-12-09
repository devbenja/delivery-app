// "Cupones" (Fase 22): el comercio crea descuentos para su negocio, ve cuántas veces se usaron y los desactiva.
// Contrato: contracts/api/pedidos.openapi.yaml v0.9.0, por el gateway (/api/cupones).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { cuponFalso, gatewayFalso, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

async function abrir(prepara?: (gw: ReturnType<typeof gatewayFalso>) => void) {
  const gw = gatewayFalso();
  prepara?.(gw);
  sesionIniciada();
  render(<App />);
  const seccion = await screen.findByRole('region', { name: 'Cupones' });
  return { gw, seccion: within(seccion), user: userEvent.setup() };
}

describe('Cupones del comercio', () => {
  it('lista los cupones con su descuento, cuántos usos lleva y su estado', async () => {
    const { seccion } = await abrir((gw) => {
      gw.estado.cupones = [cuponFalso('VIGORON', { usos: 37, limite_usos: 100, tope_centavos: 5000 }), cuponFalso('AGOTADO1', { usos: 10, limite_usos: 10 }), cuponFalso('VIEJO', { activo: false })];
    });

    const vigoron = await seccion.findByRole('listitem', { name: 'Cupón VIGORON' });
    expect(vigoron).toHaveTextContent('20 % de descuento (hasta C$50.00)');
    expect(vigoron).toHaveTextContent('37 de 100 usos');
    expect(vigoron).toHaveTextContent('Activo');
    expect(seccion.getByRole('listitem', { name: 'Cupón AGOTADO1' })).toHaveTextContent('Agotado');
    const viejo = seccion.getByRole('listitem', { name: 'Cupón VIEJO' });
    expect(viejo).toHaveTextContent('Desactivado');
    expect(within(viejo).queryByRole('button', { name: 'Desactivar' })).toBeNull();
  });

  it('sin cupones, invita a crear el primero', async () => {
    const { seccion } = await abrir();
    expect(await seccion.findByText(/Todavía no tienes cupones/)).toBeInTheDocument();
  });

  it('crea un cupón: manda lo que dice el contrato y aparece primero en la lista', async () => {
    const { gw, seccion, user } = await abrir();
    await seccion.findByText(/Todavía no tienes cupones/);

    await user.type(seccion.getByLabelText('Código'), 'martes2x1');
    await user.type(seccion.getByLabelText('Descripción'), '20 % los martes');
    await user.type(seccion.getByLabelText('Descuento (%)'), '20');
    await user.type(seccion.getByLabelText('Vence el'), '2026-12-31');
    await user.type(seccion.getByLabelText('Usos en total'), '50');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));

    expect(await seccion.findByRole('listitem', { name: 'Cupón MARTES2X1' })).toHaveTextContent('0 de 50 usos');
    expect(gw.llamadasA('POST', '/api/cupones')[0].body).toEqual({
      codigo: 'MARTES2X1',
      descripcion: '20 % los martes',
      tipo: 'PORCENTAJE',
      valor: 20,
      vigente_hasta: '2026-12-31T23:59:59-06:00',
      limite_usos: 50,
      limite_por_cliente: 1,
    });
    expect(seccion.getByLabelText('Código')).toHaveValue('');
  });

  it('monto fijo: el campo pide córdobas y no hay tope', async () => {
    const { gw, seccion, user } = await abrir();
    await seccion.findByText(/Todavía no tienes cupones/);

    await user.selectOptions(seccion.getByLabelText('Tipo'), 'MONTO_FIJO');
    expect(seccion.queryByLabelText(/Tope/)).toBeNull();
    await user.type(seccion.getByLabelText('Código'), 'REGALO50');
    await user.type(seccion.getByLabelText('Descripción'), 'C$50 de regalo');
    await user.type(seccion.getByLabelText('Descuento (C$)'), '50');
    await user.type(seccion.getByLabelText('Compra mínima (C$)'), '300');
    await user.type(seccion.getByLabelText('Vence el'), '2026-12-31');
    await user.type(seccion.getByLabelText('Usos en total'), '20');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));

    await seccion.findByRole('listitem', { name: 'Cupón REGALO50' });
    expect(gw.llamadasA('POST', '/api/cupones')[0].body).toMatchObject({ tipo: 'MONTO_FIJO', valor: 5000, minimo_compra_centavos: 30000 });
  });

  it('lo que está mal se dice antes de mandar; lo que rechaza el servidor (código repetido) también se ve', async () => {
    const { gw, seccion, user } = await abrir((g) => (g.estado.cupones = [cuponFalso('VIGORON')]));
    await seccion.findByRole('listitem', { name: 'Cupón VIGORON' });

    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));
    expect(seccion.getByRole('alert')).toHaveTextContent('Código: de 4 a 20 letras, números o guiones');
    expect(gw.llamadasA('POST', '/api/cupones')).toHaveLength(0);

    await user.type(seccion.getByLabelText('Código'), 'vigoron');
    await user.type(seccion.getByLabelText('Descripción'), 'Otra vez');
    await user.type(seccion.getByLabelText('Descuento (%)'), '10');
    await user.type(seccion.getByLabelText('Vence el'), '2026-12-31');
    await user.type(seccion.getByLabelText('Usos en total'), '5');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));
    expect(await seccion.findByRole('alert')).toHaveTextContent('Ya existe un cupón con el código VIGORON');
  });

  it('desactivar: pide el cambio y el cupón queda desactivado, sin botón', async () => {
    const { gw, seccion, user } = await abrir((g) => (g.estado.cupones = [cuponFalso('VIGORON')]));
    const item = await seccion.findByRole('listitem', { name: 'Cupón VIGORON' });

    await user.click(within(item).getByRole('button', { name: 'Desactivar' }));

    expect(await within(item).findByText('Desactivado')).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: 'Desactivar' })).toBeNull();
    expect(gw.llamadasA('POST', `/api/cupones/${gw.estado.cupones[0].id}/desactivar`)).toHaveLength(1);
  });
});
