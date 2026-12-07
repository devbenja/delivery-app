// Las secciones de solo lectura: métricas del día, pedidos en curso, comercios y repartidores conectados.
import { render, screen, within } from '@testing-library/react';
import { App } from '../src/App';
import { comercio, gatewayFalso, nuevoId, pedido, sesionIniciada } from './support/gateway-falso';

describe('tablero de la torre de control', () => {
  it('métricas del día (Managua): facturado, ticket promedio, entregados y cancelados por motivo', async () => {
    gatewayFalso();
    sesionIniciada();
    render(<App />);

    const metricas = await screen.findByRole('region', { name: 'Métricas del día' });
    expect(await within(metricas).findByRole('article', { name: 'Facturado' })).toHaveTextContent('C$12,345.00');
    expect(within(metricas).getByRole('article', { name: 'Ticket promedio' })).toHaveTextContent('C$425.69');
    expect(within(metricas).getByRole('article', { name: 'Entregados' })).toHaveTextContent('29');
    expect(within(metricas).getByRole('article', { name: 'En curso' })).toHaveTextContent('7');
    const cancelados = within(metricas).getByRole('article', { name: 'Cancelados' });
    expect(cancelados).toHaveTextContent('3');
    expect(cancelados).toHaveTextContent('Sin stock: 2');
    expect(cancelados).toHaveTextContent('Pago vencido: 1');
  });

  it('pedidos en curso de toda la plataforma, con el nombre del comercio y la etapa', async () => {
    const gw = gatewayFalso();
    const fritanga = comercio('Fritanga Doña Tina');
    gw.estado.comercios.push(fritanga);
    gw.estado.pedidos.push(pedido(fritanga.id, 'EN_CAMINO', { calle: 'Bolonia, del Canal 2 1c al sur' }), pedido(fritanga.id, 'ENTREGADO'));
    sesionIniciada();
    render(<App />);

    const seccion = await screen.findByRole('region', { name: 'Pedidos en curso' });
    const filas = await within(seccion).findAllByRole('row');
    expect(filas).toHaveLength(2); // encabezado + 1 pedido (el entregado no está en curso)
    expect(filas[1]).toHaveTextContent('Fritanga Doña Tina');
    expect(filas[1]).toHaveTextContent('En camino');
    expect(filas[1]).toHaveTextContent('C$300.00');
    expect(gw.llamadasA('GET', '/api/pedidos?')[0].url).toBe('/api/pedidos?estado=CONFIRMADO%2CEN_PREPARACION%2CLISTO_PARA_RETIRO%2CEN_CAMINO&limite=50');
  });

  it('comercios: abierto ahora, cerrado o sin horario cargado', async () => {
    const gw = gatewayFalso();
    const abierto = comercio('Asados El Gordo');
    const cerrado = comercio('Café La Garza (cerrado)');
    const sinHorario = comercio('Quesillos Nagarote');
    gw.estado.comercios.push(abierto, cerrado, sinHorario);
    gw.estado.abiertos.add(abierto.id);
    sesionIniciada();
    render(<App />);

    const seccion = await screen.findByRole('region', { name: 'Comercios' });
    expect(await within(seccion).findByRole('listitem', { name: 'Asados El Gordo' })).toHaveTextContent('Abierto');
    expect(within(seccion).getByRole('listitem', { name: 'Café La Garza (cerrado)' })).toHaveTextContent('Cerrado');
    expect(within(seccion).getByRole('listitem', { name: 'Quesillos Nagarote' })).toHaveTextContent('Sin horario');
    expect(within(seccion).getByText('1 de 3 abiertos ahora')).toBeInTheDocument();
  });

  it('repartidores conectados: cuántos libres y cuántos con pedido, y el mapa', async () => {
    const gw = gatewayFalso();
    const ahora = new Date().toISOString();
    gw.estado.conectados.push(
      { repartidor_id: nuevoId(), lat: 12.13, lng: -86.25, actualizado_en: ahora, ocupado: false, pedido_id: null },
      { repartidor_id: nuevoId(), lat: 12.14, lng: -86.26, actualizado_en: ahora, ocupado: true, pedido_id: nuevoId() },
      { repartidor_id: nuevoId(), lat: 12.15, lng: -86.27, actualizado_en: ahora, ocupado: true, pedido_id: nuevoId() },
    );
    sesionIniciada();
    render(<App />);

    const seccion = await screen.findByRole('region', { name: 'Repartidores conectados' });
    expect(await within(seccion).findByText('3 conectados')).toBeInTheDocument();
    expect(within(seccion).getByText('1 libre')).toBeInTheDocument();
    expect(within(seccion).getByText('2 con pedido')).toBeInTheDocument();
    expect(within(seccion).getByTitle('Mapa de repartidores')).toBeInTheDocument();
  });

  it('sin repartidores conectados lo dice', async () => {
    gatewayFalso();
    sesionIniciada();
    render(<App />);
    const seccion = await screen.findByRole('region', { name: 'Repartidores conectados' });
    expect(await within(seccion).findByText('Ningún repartidor conectado ahora')).toBeInTheDocument();
  });
});
