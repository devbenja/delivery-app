// Fase 22: cómo se ve un cupón en el panel y cómo el formulario arma el pedido al gateway.
import { cuerpoDelFormulario, estadoDelCupon, FORMULARIO_VACIO, textoDescuento, type Cupon } from '../src/cupones';

const AHORA = new Date('2026-12-09T18:00:00Z');
const cupon = (cambios: Partial<Cupon> = {}): Cupon => ({
  id: 'c1',
  codigo: 'VIGORON',
  descripcion: '20 % los martes',
  comercio_id: 'yo',
  tipo: 'PORCENTAJE',
  valor: 20,
  tope_centavos: null,
  minimo_compra_centavos: 0,
  vigente_desde: '2026-12-01T06:00:00Z',
  vigente_hasta: '2026-12-31T06:00:00Z',
  limite_usos: 100,
  limite_por_cliente: 1,
  usos: 3,
  activo: true,
  creado_en: '2026-12-01T06:00:00Z',
  ...cambios,
});

describe('estadoDelCupon', () => {
  it.each([
    [{}, 'Activo'],
    [{ activo: false }, 'Desactivado'],
    [{ vigente_hasta: '2026-12-09T17:00:00Z' }, 'Vencido'],
    [{ vigente_desde: '2026-12-10T06:00:00Z' }, 'Programado'],
    [{ usos: 100 }, 'Agotado'],
  ] as const)('%o → %s', (cambios, texto) => {
    expect(estadoDelCupon(cupon(cambios), AHORA).texto).toBe(texto);
  });
});

describe('textoDescuento', () => {
  it('porcentaje, con o sin tope; monto fijo; y el mínimo', () => {
    expect(textoDescuento(cupon())).toBe('20 % de descuento');
    expect(textoDescuento(cupon({ tope_centavos: 5000 }))).toBe('20 % de descuento (hasta C$50.00)');
    expect(textoDescuento(cupon({ tipo: 'MONTO_FIJO', valor: 7500, minimo_compra_centavos: 30000 }))).toBe('C$75.00 de descuento · compra mínima C$300.00');
  });
});

describe('cuerpoDelFormulario', () => {
  const lleno = { ...FORMULARIO_VACIO, codigo: ' vigoron ', descripcion: '20 % los martes', valor: '20', venceEl: '2026-12-31', usos: '50' };

  it('arma el pedido: código en mayúsculas, vence al final de ese día en Managua', () => {
    expect(cuerpoDelFormulario(lleno)).toEqual({
      cuerpo: { codigo: 'VIGORON', descripcion: '20 % los martes', tipo: 'PORCENTAJE', valor: 20, vigente_hasta: '2026-12-31T23:59:59-06:00', limite_usos: 50, limite_por_cliente: 1 },
    });
  });

  it('montos en córdobas → centavos; el tope solo en porcentaje', () => {
    const r = cuerpoDelFormulario({ ...lleno, tipo: 'MONTO_FIJO', valor: '75.50', minimo: '300', tope: '10', empiezaEl: '2026-12-15', porCliente: '3' });
    expect(r).toEqual({
      cuerpo: expect.objectContaining({ tipo: 'MONTO_FIJO', valor: 7550, minimo_compra_centavos: 30000, vigente_desde: '2026-12-15T00:00:00-06:00', limite_por_cliente: 3 }),
    });
    expect('cuerpo' in r && r.cuerpo).not.toHaveProperty('tope_centavos');
    expect(cuerpoDelFormulario({ ...lleno, tope: '50' })).toEqual({ cuerpo: expect.objectContaining({ tope_centavos: 5000 }) });
  });

  it('dice qué falta o está mal, campo por campo', () => {
    expect(cuerpoDelFormulario({ ...FORMULARIO_VACIO, codigo: 'a b', valor: '120', usos: '0' })).toEqual({
      errores: [
        'Código: de 4 a 20 letras, números o guiones',
        'Descripción: escribe de 3 a 120 caracteres',
        'Descuento: un porcentaje va de 1 a 100',
        'Vence el: elige una fecha',
        'Usos en total: un número entero desde 1',
      ],
    });
  });
});
