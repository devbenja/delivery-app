// "Mis productos": ver el menú propio y cambiar stock, precio, agregar y quitar.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { COMERCIO, gatewayFalso, producto, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

function iniciar() {
  const gw = gatewayFalso();
  gw.estado.productos.push(producto('Pizza muzzarella', 1250, 3), producto('Empanada', 300, 0));
  sesionIniciada();
  render(<App />);
  return { gw, user: userEvent.setup() };
}

const fila = async (nombre: string) => within(await screen.findByRole('row', { name: new RegExp(nombre) }));

describe('Mis productos', () => {
  it('lista el menú del comercio logueado con precio y stock', async () => {
    const { gw } = iniciar();

    const pizza = await fila('Pizza muzzarella');
    expect(pizza.getByText('C$12.50')).toBeInTheDocument();
    expect(pizza.getByLabelText('Stock de Pizza muzzarella')).toHaveTextContent('3');
    expect((await fila('Empanada')).getByText('Sin stock')).toBeInTheDocument();
    expect(gw.llamadasA('GET', `/api/comercios/${COMERCIO.id}/productos`)).toHaveLength(1);
  });

  it('"+" suma una unidad con PATCH { stock } y muestra el valor nuevo', async () => {
    const { gw, user } = iniciar();
    const pizza = await fila('Pizza muzzarella');

    await user.click(pizza.getByRole('button', { name: 'Sumar uno a Pizza muzzarella' }));

    expect(await pizza.findByText('4')).toBeInTheDocument();
    const [patch] = gw.llamadasA('PATCH', '/api/productos/');
    expect(patch.body).toEqual({ stock: 4 });
    expect(patch.authorization).toBe('Bearer token-de-prueba');
  });

  it('"−" resta una unidad, y está deshabilitado con stock 0', async () => {
    const { gw, user } = iniciar();

    expect((await fila('Empanada')).getByRole('button', { name: 'Restar uno a Empanada' })).toBeDisabled();
    await user.click((await fila('Pizza muzzarella')).getByRole('button', { name: 'Restar uno a Pizza muzzarella' }));

    expect(await (await fila('Pizza muzzarella')).findByText('2')).toBeInTheDocument();
    expect(gw.llamadasA('PATCH', '/api/productos/')[0].body).toEqual({ stock: 2 });
  });

  it('cambiar el precio manda precio_centavos (punto decimal, como en Nicaragua)', async () => {
    const { gw, user } = iniciar();
    const pizza = await fila('Pizza muzzarella');
    const precio = pizza.getByLabelText('Precio de Pizza muzzarella');

    await user.clear(precio);
    await user.type(precio, '13.75');
    await user.click(pizza.getByRole('button', { name: 'Guardar precio de Pizza muzzarella' }));

    expect(await pizza.findByText('C$13.75')).toBeInTheDocument();
    expect(gw.llamadasA('PATCH', '/api/productos/')[0].body).toEqual({ precio_centavos: 1375 });
  });

  it('lo que se escribe apenas aparece la fila no se pierde', async () => {
    // Escribe en el mismo instante en que el campo entra al DOM, antes de que corran los efectos de React.
    const observador = new MutationObserver(() => {
      const campo = document.querySelector<HTMLInputElement>('input[aria-label="Precio de Pizza muzzarella"]');
      if (!campo) return;
      observador.disconnect();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, '13.75');
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    });
    observador.observe(document.body, { childList: true, subtree: true });
    iniciar();

    expect((await fila('Pizza muzzarella')).getByLabelText('Precio de Pizza muzzarella')).toHaveValue('13.75');
  });

  it('un precio inválido no se manda y se avisa', async () => {
    const { gw, user } = iniciar();
    const pizza = await fila('Pizza muzzarella');
    const precio = pizza.getByLabelText('Precio de Pizza muzzarella');

    await user.clear(precio);
    await user.type(precio, 'gratis');
    await user.click(pizza.getByRole('button', { name: 'Guardar precio de Pizza muzzarella' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Precio inválido');
    expect(gw.llamadasA('PATCH', '/api/productos/')).toHaveLength(0);
  });

  it('agregar un producto manda POST /api/productos y aparece en la lista', async () => {
    const { gw, user } = iniciar();
    await fila('Pizza muzzarella');

    await user.type(screen.getByLabelText('Nombre'), 'Quesillo');
    await user.type(screen.getByLabelText('Precio'), '2.5');
    await user.type(screen.getByLabelText('Stock inicial'), '8');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(await fila('Quesillo')).toBeTruthy();
    expect(gw.llamadasA('POST', '/api/productos')[0].body).toEqual({ nombre: 'Quesillo', precio_centavos: 250, moneda: 'NIO', stock: 8 });
  });

  it('quitar un producto pide confirmación y manda DELETE', async () => {
    const { gw, user } = iniciar();
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    await user.click((await fila('Empanada')).getByRole('button', { name: 'Quitar Empanada' }));

    await vi.waitFor(() => expect(screen.queryByRole('row', { name: /Empanada/ })).not.toBeInTheDocument());
    expect(gw.llamadasA('DELETE', '/api/productos/')).toHaveLength(1);
  });

  it('si no confirma, no se borra nada', async () => {
    const { gw, user } = iniciar();
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    await user.click((await fila('Empanada')).getByRole('button', { name: 'Quitar Empanada' }));

    expect(screen.getByRole('row', { name: /Empanada/ })).toBeInTheDocument();
    expect(gw.llamadasA('DELETE', '/api/productos/')).toHaveLength(0);
  });
});

describe('Buscar, filtrar y el resumen de arriba', () => {
  it('el buscador filtra por nombre sin importar tildes ni mayúsculas', async () => {
    const { user } = iniciar();
    await fila('Pizza muzzarella');

    await user.type(screen.getByLabelText('Buscar producto'), 'MUZZARÉLLA');

    expect(screen.getByRole('row', { name: /Pizza muzzarella/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Empanada/ })).not.toBeInTheDocument();
  });

  it('el filtro "Agotados" deja solo los productos sin stock, y avisa si nada coincide', async () => {
    const { user } = iniciar();
    await fila('Pizza muzzarella');

    await user.click(screen.getByRole('button', { name: /Agotados/ }));
    expect(screen.getByRole('button', { name: /Agotados/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('row', { name: /Empanada/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Pizza/ })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Buscar producto'), 'pizza');
    expect(screen.getByText('Ningún producto coincide con la búsqueda.')).toBeInTheDocument();
  });

  it('los indicadores cuentan el menú y se actualizan al cambiar el stock', async () => {
    const { user } = iniciar();
    const resumen = within(screen.getByRole('region', { name: 'Resumen del día' }));
    await fila('Pizza muzzarella');

    const indicador = (titulo: string) => resumen.getByRole('article', { name: titulo });
    await vi.waitFor(() => expect(indicador('Productos en el menú')).toHaveTextContent('2'));
    expect(indicador('Agotados')).toHaveTextContent('1');
    expect(indicador('Unidades en stock')).toHaveTextContent('3');
    expect(indicador('Unidades en stock')).toHaveTextContent('1 con poco stock');

    await user.click((await fila('Empanada')).getByRole('button', { name: 'Sumar uno a Empanada' }));

    await vi.waitFor(() => expect(indicador('Agotados')).toHaveTextContent('0'));
    expect(indicador('Unidades en stock')).toHaveTextContent('4');
  });
});
