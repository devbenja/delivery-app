// Fase 18: las fotos en el panel. Subir en sí (achicar y PUT directo) lo prueba test/fotos.test.ts;
// acá se reemplaza por un falso que deja la foto "subida" en el gateway de mentira.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { COMERCIO, gatewayFalso, producto, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

const subidas = vi.hoisted(() => ({ subirFoto: vi.fn() }));
vi.mock('../src/fotos', async (original) => ({ ...(await original<typeof import('../src/fotos')>()), subirFoto: subidas.subirFoto }));

const FOTO = { url: 'http://localhost:9000/delivery-fotos/productos/p/s/grande.webp', miniatura_url: 'http://localhost:9000/delivery-fotos/productos/p/s/miniatura.webp' };

function iniciar() {
  const gw = gatewayFalso();
  gw.estado.productos.push(producto('Vigorón', 12000, 5), { ...producto('Nacatamal', 9000, 3), foto: FOTO });
  sesionIniciada();
  render(<App />);
  return { gw, user: userEvent.setup() };
}

const fila = async (nombre: string) => within(await screen.findByRole('row', { name: new RegExp(nombre) }));
const imagen = (nombre: string) => new File([new Uint8Array(10)], nombre, { type: 'image/jpeg' });

describe('fotos en el panel', () => {
  beforeEach(() => subidas.subirFoto.mockReset());

  it('un producto con foto muestra su miniatura; uno sin foto, su ícono', async () => {
    iniciar();

    expect((await fila('Nacatamal')).getByRole('img', { name: 'Foto de Nacatamal' })).toHaveAttribute('src', FOTO.miniatura_url);
    expect((await fila('Vigorón')).queryByRole('img')).toBeNull();
  });

  it('elegir un archivo sube la foto del producto y muestra la nueva', async () => {
    const { gw, user } = iniciar();
    subidas.subirFoto.mockImplementation(async (_api, de: { producto: string }) => {
      gw.estado.productos.find((p) => p.id === de.producto)!.foto = FOTO;
    });
    const vigoron = await fila('Vigorón');

    await user.upload(vigoron.getByLabelText('Agregar la foto de Vigorón'), imagen('vigoron.jpg'));

    expect(await vigoron.findByRole('img', { name: 'Foto de Vigorón' })).toBeInTheDocument();
    expect(subidas.subirFoto).toHaveBeenCalledWith(expect.anything(), { producto: gw.estado.productos.find((p) => p.nombre === 'Vigorón')!.id }, expect.any(File));
  });

  it('si la subida falla, se avisa y el producto queda como estaba', async () => {
    const { user } = iniciar();
    subidas.subirFoto.mockRejectedValue(new Error('No se pudo subir la foto. Intenta de nuevo.'));
    const vigoron = await fila('Vigorón');

    await user.upload(vigoron.getByLabelText('Agregar la foto de Vigorón'), imagen('vigoron.jpg'));

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo subir la foto');
    expect(vigoron.queryByRole('img')).toBeNull();
  });

  it('"Quitar la foto" la borra (DELETE) y vuelve el ícono', async () => {
    const { gw, user } = iniciar();
    const nacatamal = await fila('Nacatamal');

    await user.click(nacatamal.getByRole('button', { name: 'Quitar la foto de Nacatamal' }));

    await vi.waitFor(() => expect(nacatamal.queryByRole('img')).toBeNull());
    expect(gw.llamadasA('DELETE', '/api/productos/')[0].url).toMatch(/\/foto$/);
  });

  it('la foto del local: se ve la actual y se puede quitar', async () => {
    const { gw, user } = iniciar();
    gw.estado.fotoLocal = FOTO;

    expect(await screen.findByRole('img', { name: `Foto de ${COMERCIO.nombre}` })).toHaveAttribute('src', FOTO.url);
    await user.click(screen.getByRole('button', { name: 'Quitar' }));

    await vi.waitFor(() => expect(screen.queryByRole('img', { name: `Foto de ${COMERCIO.nombre}` })).toBeNull());
    expect(gw.llamadasA('DELETE', '/api/comercios/me/foto')).toHaveLength(1);
  });

  it('la foto del local se sube como { comercio: true }', async () => {
    const { gw, user } = iniciar();
    subidas.subirFoto.mockImplementation(async () => {
      gw.estado.fotoLocal = FOTO;
    });

    await user.upload(await screen.findByLabelText('Elegir la foto del local'), imagen('local.jpg'));

    expect(await screen.findByRole('img', { name: `Foto de ${COMERCIO.nombre}` })).toBeInTheDocument();
    expect(subidas.subirFoto).toHaveBeenCalledWith(expect.anything(), { comercio: true }, expect.any(File));
  });
});
