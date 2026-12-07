// Cuándo está abierto un comercio (contracts/api/catalogo.openapi.yaml v0.2.0, "Horario semanal").
// Managua está en UTC−6 todo el año. El 7 de diciembre de 2026 es lunes.
import { abiertoEn, problemasDeLaSemana, type Semana } from '../src/horario/horario';

const vacia = (): Semana => ({ lunes: [], martes: [], miercoles: [], jueves: [], viernes: [], sabado: [], domingo: [] });
const semana = (cambios: Partial<Semana>): Semana => ({ ...vacia(), ...cambios });
const en = (iso: string) => new Date(iso);

describe('abiertoEn: ¿está abierto el comercio en este instante?', () => {
  const lunes8a22 = semana({ lunes: [{ abre: '08:00', cierra: '22:00' }] });

  it.each([
    ['2026-12-07T13:59:59Z', false, 'lunes 07:59:59 en Managua: todavía no abrió'],
    ['2026-12-07T14:00:00Z', true, 'lunes 08:00 en punto: abre'],
    ['2026-12-08T03:59:59Z', true, 'lunes 21:59:59: abierto'],
    ['2026-12-08T04:00:00Z', false, 'lunes 22:00 en punto: ya cerró'],
    ['2026-12-07T18:00:00Z', true, 'lunes 12:00'],
    ['2026-12-08T18:00:00Z', false, 'martes 12:00: el martes no tiene franjas'],
  ])('%s → %s (%s)', (instante, esperado) => {
    expect(abiertoEn(lunes8a22, en(instante))).toBe(esperado);
  });

  it('usa el día de Managua, no el de UTC: lunes 05:00 UTC todavía es domingo 23:00 en Managua', () => {
    const soloDomingoDeNoche = semana({ domingo: [{ abre: '20:00', cierra: '24:00' }] });

    expect(abiertoEn(soloDomingoDeNoche, en('2026-12-07T05:00:00Z'))).toBe(true);
    expect(abiertoEn(soloDomingoDeNoche, en('2026-12-07T05:59:59Z'))).toBe(true); // 23:59:59
    expect(abiertoEn(soloDomingoDeNoche, en('2026-12-07T06:00:00Z'))).toBe(false); // lunes 00:00
  });

  it('con dos franjas (almuerzo y cena) está cerrado entre una y otra', () => {
    const partido = semana({ lunes: [{ abre: '11:00', cierra: '14:30' }, { abre: '17:00', cierra: '22:00' }] });

    expect(abiertoEn(partido, en('2026-12-07T19:00:00Z'))).toBe(true); // 13:00
    expect(abiertoEn(partido, en('2026-12-07T21:00:00Z'))).toBe(false); // 15:00
    expect(abiertoEn(partido, en('2026-12-08T00:00:00Z'))).toBe(true); // 18:00
  });

  it('una semana sin franjas está siempre cerrada', () => {
    expect(abiertoEn(vacia(), en('2026-12-07T18:00:00Z'))).toBe(false);
  });
});

describe('problemasDeLaSemana: reglas que el esquema del contrato no puede expresar', () => {
  it('una semana bien cargada no tiene problemas', () => {
    expect(problemasDeLaSemana(semana({ lunes: [{ abre: '17:00', cierra: '22:00' }, { abre: '11:00', cierra: '14:30' }] }))).toEqual([]);
  });

  it('el cierre debe ser después de la apertura (una franja no cruza la medianoche)', () => {
    expect(problemasDeLaSemana(semana({ viernes: [{ abre: '20:00', cierra: '02:00' }] }))).toEqual([
      { campo: 'semana.viernes[0]', mensaje: expect.stringMatching(/cierra.*después/) },
    ]);
    expect(problemasDeLaSemana(semana({ viernes: [{ abre: '10:00', cierra: '10:00' }] }))).toHaveLength(1);
    expect(problemasDeLaSemana(semana({ viernes: [{ abre: '24:00', cierra: '24:00' }] }))).toHaveLength(1);
  });

  it('las franjas de un mismo día no se pueden pisar', () => {
    const problemas = problemasDeLaSemana(semana({ sabado: [{ abre: '11:00', cierra: '15:00' }, { abre: '14:00', cierra: '22:00' }] }));
    expect(problemas).toEqual([{ campo: 'semana.sabado', mensaje: expect.stringMatching(/pisan/) }]);
  });

  it('que una termine justo cuando empieza la otra no es pisarse', () => {
    expect(problemasDeLaSemana(semana({ sabado: [{ abre: '11:00', cierra: '15:00' }, { abre: '15:00', cierra: '22:00' }] }))).toEqual([]);
  });
});
