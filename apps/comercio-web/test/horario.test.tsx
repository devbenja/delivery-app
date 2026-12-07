// "Horario" (Fase 14): el comercio carga a qué hora abre cada día, en hora de Managua.
// Contrato: contracts/api/catalogo.openapi.yaml v0.2.0 (GET y PUT /comercios/me/horario).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { gatewayFalso, sesionIniciada } from './support/gateway-falso';

vi.mock('../src/alerta', () => ({ sonarAlerta: vi.fn() }));

const horario = () => within(screen.getByRole('region', { name: 'Horario de atención' }));
const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const todos = (franjas: { abre: string; cierra: string }[]) => Object.fromEntries(DIAS.map((d) => [d, franjas]));

function iniciar() {
  const gw = gatewayFalso();
  sesionIniciada();
  return { gw, user: userEvent.setup() };
}

/** Escribe una hora en un <input type="time"> (borra lo que tenía). */
async function hora(user: ReturnType<typeof userEvent.setup>, etiqueta: string, valor: string) {
  const campo = horario().getByLabelText(etiqueta);
  await user.clear(campo);
  await user.type(campo, valor);
}

describe('Horario', () => {
  it('sin horario cargado avisa que los clientes lo ven cerrado, y todos los días aparecen cerrados', async () => {
    iniciar();
    render(<App />);

    expect(await horario().findByText(/Todavía no cargaste tu horario/)).toBeInTheDocument();
    expect(horario().getByText('Sin horario')).toBeInTheDocument();
    for (const dia of ['Lunes', 'Domingo']) expect(horario().getByRole('checkbox', { name: `Abierto el ${dia.toLowerCase()}` })).not.toBeChecked();
  });

  it('muestra el horario guardado y si está abierto ahora', async () => {
    const { gw } = iniciar();
    gw.estado.horario = { semana: { ...todos([{ abre: '11:00', cierra: '22:00' }]), domingo: [] }, actualizado_en: '2026-12-06T12:00:00Z' };
    gw.estado.abiertoAhora = true;
    render(<App />);

    expect(await horario().findByText('Abierto ahora')).toBeInTheDocument();
    expect(horario().getByLabelText('Abre el lunes')).toHaveValue('11:00');
    expect(horario().getByLabelText('Cierra el lunes')).toHaveValue('22:00');
    expect(horario().getByRole('checkbox', { name: 'Abierto el domingo' })).not.toBeChecked();
  });

  it('abrir un día, copiarlo a toda la semana y guardar manda la semana entera', async () => {
    const { gw, user } = iniciar();
    render(<App />);

    await user.click(await horario().findByRole('checkbox', { name: 'Abierto el lunes' }));
    await hora(user, 'Abre el lunes', '08:00');
    await hora(user, 'Cierra el lunes', '21:30');
    await user.click(horario().getByRole('button', { name: 'Copiar el lunes a todos los días' }));
    await user.click(horario().getByRole('button', { name: 'Guardar horario' }));

    expect(await horario().findByText('Horario guardado')).toBeInTheDocument();
    expect(gw.llamadasA('PUT', '/api/comercios/me/horario').at(-1)!.body).toEqual({ semana: todos([{ abre: '08:00', cierra: '21:30' }]) });
    expect(horario().queryByText(/Todavía no cargaste tu horario/)).not.toBeInTheDocument();
  });

  it('almuerzo y cena: dos franjas el mismo día; cerrar a las 00:00 es hasta la medianoche (24:00)', async () => {
    const { gw, user } = iniciar();
    render(<App />);

    await user.click(await horario().findByRole('checkbox', { name: 'Abierto el viernes' }));
    await hora(user, 'Abre el viernes', '11:00');
    await hora(user, 'Cierra el viernes', '14:30');
    await user.click(horario().getByRole('button', { name: 'Agregar otra franja el viernes' }));
    await hora(user, 'Abre el viernes (2)', '18:00');
    await hora(user, 'Cierra el viernes (2)', '00:00');
    await user.click(horario().getByRole('button', { name: 'Guardar horario' }));

    await horario().findByText('Horario guardado');
    expect(gw.llamadasA('PUT', '/api/comercios/me/horario').at(-1)!.body).toMatchObject({
      semana: {
        lunes: [],
        viernes: [
          { abre: '11:00', cierra: '14:30' },
          { abre: '18:00', cierra: '24:00' },
        ],
      },
    });
  });

  it('si el servidor rechaza el horario, muestra qué día está mal', async () => {
    const { user } = iniciar();
    render(<App />);

    await user.click(await horario().findByRole('checkbox', { name: 'Abierto el martes' }));
    await hora(user, 'Abre el martes', '22:00');
    await hora(user, 'Cierra el martes', '10:00');
    await user.click(horario().getByRole('button', { name: 'Guardar horario' }));

    expect(await horario().findByRole('alert')).toHaveTextContent(/martes.*cierra debe ser después de abre/);
  });
});
