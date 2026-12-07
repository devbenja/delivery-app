// Abierto / Cerrado y la cotización de envío en la app (Fase 14). Managua es UTC−6; el 7/12/2026 es lunes.
import { cotizacionVigente, estadoDeApertura, type Semana } from '../src/envio';

const vacia = (): Semana => ({ lunes: [], martes: [], miercoles: [], jueves: [], viernes: [], sabado: [], domingo: [] });
const todos = (franjas: Semana['lunes']): Semana => ({ lunes: franjas, martes: franjas, miercoles: franjas, jueves: franjas, viernes: franjas, sabado: franjas, domingo: franjas });
/** Hora de Managua del lunes 7/12/2026 → instante UTC. */
const lunesALas = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00-06:00`);

describe('estadoDeApertura', () => {
  it('sin horario cargado: cerrado', () => {
    expect(estadoDeApertura(undefined, lunesALas('12:00'))).toEqual({ abierto: false, texto: 'Cerrado' });
  });

  it('abierto: dice hasta qué hora', () => {
    expect(estadoDeApertura(todos([{ abre: '08:00', cierra: '22:00' }]), lunesALas('12:00'))).toEqual({ abierto: true, texto: 'Abierto · cierra a las 22:00' });
  });

  it('abierto hasta la medianoche', () => {
    expect(estadoDeApertura(todos([{ abre: '18:00', cierra: '24:00' }]), lunesALas('20:00')).texto).toBe('Abierto · cierra a la medianoche');
  });

  it('las 24 horas todos los días', () => {
    expect(estadoDeApertura(todos([{ abre: '00:00', cierra: '24:00' }]), lunesALas('03:00')).texto).toBe('Abierto las 24 horas');
  });

  it('cerrado antes de abrir: abre hoy', () => {
    expect(estadoDeApertura(todos([{ abre: '08:00', cierra: '22:00' }]), lunesALas('07:30'))).toEqual({ abierto: false, texto: 'Cerrado · abre hoy a las 08:00' });
  });

  it('cerrado entre el almuerzo y la cena: abre hoy otra vez', () => {
    const partido = todos([{ abre: '11:00', cierra: '14:30' }, { abre: '17:00', cierra: '22:00' }]);
    expect(estadoDeApertura(partido, lunesALas('15:00')).texto).toBe('Cerrado · abre hoy a las 17:00');
  });

  it('cerrado después de cerrar: abre mañana', () => {
    expect(estadoDeApertura(todos([{ abre: '08:00', cierra: '22:00' }]), lunesALas('22:30')).texto).toBe('Cerrado · abre mañana a las 08:00');
  });

  it('si mañana no abre, dice qué día', () => {
    expect(estadoDeApertura({ ...vacia(), jueves: [{ abre: '09:00', cierra: '13:00' }] }, lunesALas('12:00')).texto).toBe('Cerrado · abre el jueves a las 09:00');
  });

  it('una semana sin franjas: cerrado, sin fecha de apertura', () => {
    expect(estadoDeApertura(vacia(), lunesALas('12:00'))).toEqual({ abierto: false, texto: 'Cerrado' });
  });
});

describe('cotizacionVigente', () => {
  const ahora = new Date('2026-12-07T18:00:00Z');
  const venceEn = (segundos: number) => ({ vence_en: new Date(ahora.getTime() + segundos * 1000).toISOString() });

  it('sirve si le quedan más de 30 s (lo que tarda en llegar el pedido, con margen)', () => {
    expect(cotizacionVigente(venceEn(120), ahora)).toBe(true);
  });

  it('con menos de 30 s, o vencida, hay que pedir otra', () => {
    expect(cotizacionVigente(venceEn(20), ahora)).toBe(false);
    expect(cotizacionVigente(venceEn(-5), ahora)).toBe(false);
  });
});
