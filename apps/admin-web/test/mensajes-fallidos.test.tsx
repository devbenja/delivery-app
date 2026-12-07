// La oficina de cartas sin destino: revisar, reprocesar o descartar mensajes de las DLQ. Todo queda en la auditoría.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { gatewayFalso, mensaje, sesionIniciada } from './support/gateway-falso';

async function abrirPanel(prepara?: (gw: ReturnType<typeof gatewayFalso>) => void) {
  const gw = gatewayFalso();
  prepara?.(gw);
  sesionIniciada();
  render(<App />);
  const seccion = await screen.findByRole('region', { name: 'Mensajes fallidos' });
  return { gw, seccion, user: userEvent.setup() };
}

describe('mensajes fallidos', () => {
  it('lista los pendientes con su cola, evento y motivo, y cuántos hay por cola', async () => {
    const { seccion } = await abrirPanel((gw) => {
      gw.estado.mensajes.push(mensaje('pedidos.saga'), mensaje('pedidos.saga', { motivo: 'FUERA_DE_CONTRATO' }), mensaje('despacho.pedidos', { motivo: 'JSON_INVALIDO', eventType: null }));
    });

    const filas = await within(seccion).findAllByRole('listitem', { name: /Mensaje de/ });
    expect(filas).toHaveLength(3);
    expect(filas[0]).toHaveTextContent('despacho.pedidos');
    expect(filas[0]).toHaveTextContent('JSON inválido');
    expect(filas[0]).toHaveTextContent('(sin event_type)');
    expect(within(seccion).getByRole('button', { name: 'pedidos.saga (2)' })).toBeInTheDocument();
    expect(within(seccion).getByRole('button', { name: 'despacho.pedidos (1)' })).toBeInTheDocument();
  });

  it('filtrar por cola pide solo esa cola', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => g.estado.mensajes.push(mensaje('pedidos.saga'), mensaje('despacho.pedidos')));

    await user.click(await within(seccion).findByRole('button', { name: 'pedidos.saga (1)' }));

    await vi.waitFor(() => expect(gw.llamadasA('GET', '/api/operaciones/mensajes-fallidos?').at(-1)!.url).toContain('cola=pedidos.saga'));
    expect(await within(seccion).findAllByRole('listitem', { name: /Mensaje de/ })).toHaveLength(1);
  });

  it('sin pendientes lo dice', async () => {
    const { seccion } = await abrirPanel();
    expect(await within(seccion).findByText('No hay mensajes pendientes. Todo fluye.')).toBeInTheDocument();
  });

  it('el detalle muestra el error, los intentos y el contenido como texto (nunca como HTML)', async () => {
    const { seccion, user } = await abrirPanel((gw) => gw.estado.mensajes.push(mensaje('pagos.pedido-cancelado', { contenido: '<img src=x onerror=alert(1)>' })));

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));

    const detalle = await screen.findByRole('dialog', { name: /pagos\.pedido-cancelado/ });
    expect(within(detalle).getByText('connect ECONNREFUSED 127.0.0.1:5432')).toBeInTheDocument();
    expect(within(detalle).getByText('3')).toBeInTheDocument();
    expect(within(detalle).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(detalle.querySelector('img')).toBeNull();
  });

  it('un mensaje fuera de contrato avisa que reprocesarlo tal cual lo devolverá a la DLQ; uno con reintentos agotados no', async () => {
    const { seccion, user } = await abrirPanel((gw) => gw.estado.mensajes.push(mensaje('pedidos.saga', { motivo: 'FUERA_DE_CONTRATO' })));

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));
    expect(await within(await screen.findByRole('dialog')).findByText(/reprocesarlo tal cual lo devolverá aquí/)).toBeInTheDocument();
  });

  it('reprocesar: lo manda con la nota, sale de la lista y queda en la auditoría', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => g.estado.mensajes.push(mensaje('pedidos.saga')));
    const id = gw.estado.mensajes[0].id;

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));
    const detalle = await screen.findByRole('dialog');
    expect(within(detalle).queryByText(/reprocesarlo tal cual/)).not.toBeInTheDocument();
    await user.type(within(detalle).getByLabelText('Nota (queda en la auditoría)'), 'ya se levantó la base');
    await user.click(within(detalle).getByRole('button', { name: 'Reprocesar' }));

    expect(await within(seccion).findByRole('status')).toHaveTextContent('Mensaje reprocesado: volvió a pedidos.saga');
    expect(gw.llamadasA('POST', `/api/operaciones/mensajes-fallidos/${id}/reprocesar`)[0].body).toEqual({ nota: 'ya se levantó la base' });
    expect(within(seccion).queryAllByRole('listitem', { name: /Mensaje de/ })).toHaveLength(0);
    const auditoria = screen.getByRole('region', { name: 'Auditoría' });
    expect(await within(auditoria).findByText('ya se levantó la base')).toBeInTheDocument();
    expect(within(auditoria).getByText('Reprocesó')).toBeInTheDocument();
  });

  it('descartar exige una nota de al menos 3 caracteres', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => g.estado.mensajes.push(mensaje('pedidos.saga')));

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));
    const detalle = await screen.findByRole('dialog');
    const descartar = within(detalle).getByRole('button', { name: 'Descartar' });
    expect(descartar).toBeDisabled();
    await user.type(within(detalle).getByLabelText('Nota (queda en la auditoría)'), 'ok');
    expect(descartar).toBeDisabled();
    await user.type(within(detalle).getByLabelText('Nota (queda en la auditoría)'), '!');
    await user.click(descartar);

    expect(await within(seccion).findByRole('status')).toHaveTextContent('Mensaje descartado');
    expect(gw.estado.mensajes[0].estado).toBe('DESCARTADO');
  });

  it('si RabbitMQ no acepta el reproceso (503), avisa y el mensaje sigue pendiente', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => {
      g.estado.mensajes.push(mensaje('pedidos.saga'));
      g.estado.rabbitCaido = true;
    });

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));
    const detalle = await screen.findByRole('dialog');
    await user.click(within(detalle).getByRole('button', { name: 'Reprocesar' }));

    expect(await within(detalle).findByRole('alert')).toHaveTextContent('RabbitMQ no aceptó el mensaje');
    expect(gw.estado.mensajes[0].estado).toBe('PENDIENTE');
  });

  it('si otro administrador ya lo resolvió (409), avisa y refresca la lista', async () => {
    const { gw, seccion, user } = await abrirPanel((g) => g.estado.mensajes.push(mensaje('pedidos.saga')));

    await user.click(await within(seccion).findByRole('button', { name: 'Ver detalle' }));
    const detalle = await screen.findByRole('dialog');
    gw.estado.mensajes[0].estado = 'DESCARTADO'; // lo resolvió otra persona mientras tanto
    await user.click(within(detalle).getByRole('button', { name: 'Reprocesar' }));

    expect(await within(seccion).findByRole('status')).toHaveTextContent('Otro administrador ya lo resolvió');
    expect(within(seccion).queryAllByRole('listitem', { name: /Mensaje de/ })).toHaveLength(0);
  });
});
