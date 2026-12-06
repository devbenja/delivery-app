// La pasarela simulada: tokens de prueba del contrato y cobro idempotente por referencia.
import { randomUUID } from 'node:crypto';
import { ErrorPasarela, PasarelaSimulada } from '../src/pasarela/pasarela';

const cobro = (token: string, referencia = randomUUID()) => ({ referencia, token, montoCentavos: 145050, moneda: 'NIO' });

describe('PasarelaSimulada', () => {
  let pasarela: PasarelaSimulada;
  beforeEach(() => (pasarela = new PasarelaSimulada(0)));

  it('aprueba las tarjetas de prueba aprobadas, con marca, últimos 4 y código de autorización', async () => {
    expect(await pasarela.cobrar(cobro('tok_visa_aprobada'))).toEqual({
      estado: 'APROBADO',
      tarjeta: { marca: 'VISA', ultimos4: '4242' },
      autorizacion: expect.stringMatching(/^[A-Z0-9]{6}$/),
    });
    expect((await pasarela.cobrar(cobro('tok_mastercard_aprobada'))).tarjeta).toEqual({ marca: 'MASTERCARD', ultimos4: '4444' });
    expect(pasarela.cargos).toHaveLength(2);
  });

  it('rechaza con el motivo de cada token, sin generar cargos', async () => {
    expect(await pasarela.cobrar(cobro('tok_fondos_insuficientes'))).toMatchObject({ estado: 'RECHAZADO', motivo: 'FONDOS_INSUFICIENTES' });
    expect(await pasarela.cobrar(cobro('tok_tarjeta_vencida'))).toMatchObject({ estado: 'RECHAZADO', motivo: 'TARJETA_VENCIDA' });
    expect(await pasarela.cobrar(cobro('tok_cualquier_otro'))).toMatchObject({ estado: 'RECHAZADO', motivo: 'TARJETA_RECHAZADA' });
    expect(pasarela.cargos).toHaveLength(0);
  });

  it('tok_error_pasarela falla antes de cobrar', async () => {
    await expect(pasarela.cobrar(cobro('tok_error_pasarela'))).rejects.toBeInstanceOf(ErrorPasarela);
    expect(pasarela.cargos).toHaveLength(0);
  });

  it('con la misma referencia devuelve el mismo resultado y NO cobra otra vez', async () => {
    const referencia = randomUUID();
    const primero = await pasarela.cobrar(cobro('tok_visa_aprobada', referencia));
    const segundo = await pasarela.cobrar(cobro('tok_visa_aprobada', referencia));

    expect(segundo).toEqual(primero);
    expect(pasarela.cargos).toHaveLength(1);
  });

  it('tok_timeout_tras_cobrar: cobra pero la respuesta se pierde; el reintento con la misma referencia devuelve ese cobro', async () => {
    const referencia = randomUUID();

    await expect(pasarela.cobrar(cobro('tok_timeout_tras_cobrar', referencia))).rejects.toBeInstanceOf(ErrorPasarela);
    expect(pasarela.cargos).toHaveLength(1);

    expect(await pasarela.cobrar(cobro('tok_timeout_tras_cobrar', referencia))).toMatchObject({ estado: 'APROBADO' });
    expect(pasarela.cargos).toHaveLength(1);
  });

  it('reembolsar devuelve el cargo UNA vez aunque se pida dos veces (idempotente por referencia)', async () => {
    const referencia = randomUUID();
    await pasarela.cobrar(cobro('tok_visa_aprobada', referencia));

    await pasarela.reembolsar(referencia);
    await pasarela.reembolsar(referencia);

    expect(pasarela.reembolsos).toEqual([referencia]);
  });

  it('no hay nada que reembolsar de un cobro rechazado o inexistente', async () => {
    const rechazado = randomUUID();
    await pasarela.cobrar(cobro('tok_fondos_insuficientes', rechazado));

    await pasarela.reembolsar(rechazado);
    await pasarela.reembolsar(randomUUID());

    expect(pasarela.reembolsos).toEqual([]);
  });
});
