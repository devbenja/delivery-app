// Fase 22: el ADMIN crea cupones de la plataforma (valen en todos los comercios) o de un comercio, ve los de
// todos y los desactiva. contracts/api/pedidos.openapi.yaml v0.9.0, por el gateway (/api/cupones).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { cuponFalso, gatewayFalso, nuevoId, sesionIniciada } from './support/gateway-falso';

async function abrir(prepara?: (gw: ReturnType<typeof gatewayFalso>) => void) {
  const gw = gatewayFalso();
  prepara?.(gw);
  sesionIniciada();
  render(<App />);
  const seccion = await screen.findByRole('region', { name: 'Cupones' });
  return { gw, seccion: within(seccion), user: userEvent.setup() };
}

async function llenar(seccion: ReturnType<typeof within>, user: ReturnType<typeof userEvent.setup>, codigo: string) {
  await user.type(seccion.getByLabelText('Código'), codigo);
  await user.type(seccion.getByLabelText('Descripción'), 'Bienvenida a la app');
  await user.selectOptions(seccion.getByLabelText('Tipo'), 'MONTO_FIJO');
  await user.type(seccion.getByLabelText('Descuento (C$)'), '50');
  await user.type(seccion.getByLabelText('Vence el'), '2026-12-31');
  await user.type(seccion.getByLabelText('Usos en total'), '1000');
}

describe('Cupones (ADMIN)', () => {
  it('lista los de la plataforma y los de cada comercio, con usos y estado', async () => {
    const comercio = nuevoId();
    const { seccion } = await abrir((gw) => {
      gw.estado.cupones = [cuponFalso('BIENVENIDA', { usos: 250, limite_usos: 1000 }), cuponFalso('VIGORON', { comercio_id: comercio, activo: false })];
    });

    const bienvenida = await seccion.findByRole('listitem', { name: 'Cupón BIENVENIDA' });
    expect(bienvenida).toHaveTextContent('De la plataforma');
    expect(bienvenida).toHaveTextContent('250 de 1000 usos');
    expect(bienvenida).toHaveTextContent('Activo');
    const vigoron = seccion.getByRole('listitem', { name: 'Cupón VIGORON' });
    expect(vigoron).toHaveTextContent(`Comercio #${comercio.slice(0, 8)}`);
    expect(vigoron).toHaveTextContent('Desactivado');
  });

  it('sin comercio, el cupón es de la plataforma: no manda comercio_id', async () => {
    const { gw, seccion, user } = await abrir();
    await seccion.findByText(/Todavía no hay cupones/);

    await llenar(seccion, user, 'bienvenida');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));

    expect(await seccion.findByRole('listitem', { name: 'Cupón BIENVENIDA' })).toHaveTextContent('De la plataforma');
    const cuerpo = gw.llamadasA('POST', '/api/cupones')[0].body as Record<string, unknown>;
    expect(cuerpo).toMatchObject({ codigo: 'BIENVENIDA', tipo: 'MONTO_FIJO', valor: 5000, limite_usos: 1000 });
    expect(cuerpo).not.toHaveProperty('comercio_id');
  });

  it('con el id de un comercio, el cupón es de ese comercio; un id roto no se manda', async () => {
    const comercio = nuevoId();
    const { gw, seccion, user } = await abrir();
    await seccion.findByText(/Todavía no hay cupones/);

    await llenar(seccion, user, 'SOLOAQUI');
    await user.type(seccion.getByLabelText('Comercio (id, opcional)'), 'no-es-un-id');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));
    expect(seccion.getByRole('alert')).toHaveTextContent('Comercio: pega el id completo');
    expect(gw.llamadasA('POST', '/api/cupones')).toHaveLength(0);

    await user.clear(seccion.getByLabelText('Comercio (id, opcional)'));
    await user.type(seccion.getByLabelText('Comercio (id, opcional)'), comercio);
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));

    expect(await seccion.findByRole('listitem', { name: 'Cupón SOLOAQUI' })).toHaveTextContent(`Comercio #${comercio.slice(0, 8)}`);
    expect(gw.llamadasA('POST', '/api/cupones')[0].body).toMatchObject({ comercio_id: comercio });
  });

  it('un código repetido muestra el problema', async () => {
    const { seccion, user } = await abrir((g) => (g.estado.cupones = [cuponFalso('BIENVENIDA')]));
    await seccion.findByRole('listitem', { name: 'Cupón BIENVENIDA' });

    await llenar(seccion, user, 'BIENVENIDA');
    await user.click(seccion.getByRole('button', { name: 'Crear cupón' }));

    expect(await seccion.findByRole('alert')).toHaveTextContent('Ya existe un cupón con el código BIENVENIDA');
  });

  it('desactivar cualquier cupón', async () => {
    const { gw, seccion, user } = await abrir((g) => (g.estado.cupones = [cuponFalso('VIGORON', { comercio_id: nuevoId() })]));
    const item = await seccion.findByRole('listitem', { name: 'Cupón VIGORON' });

    await user.click(within(item).getByRole('button', { name: 'Desactivar' }));

    expect(await within(item).findByText('Desactivado')).toBeInTheDocument();
    expect(gw.llamadasA('POST', `/api/cupones/${gw.estado.cupones[0].id}/desactivar`)).toHaveLength(1);
  });
});
