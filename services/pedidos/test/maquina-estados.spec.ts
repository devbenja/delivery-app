// La máquina de estados del pedido (contracts/api/pedidos.openapi.yaml v0.4.0): la tabla de transiciones
// es la única fuente de verdad de qué paso está permitido.
import { contratoApi } from '@delivery/shared';
import { EstadoPedido } from '../src/generated/prisma/client';
import { ESTADOS, ESTADOS_FINALES, origenesDe, puedePasar, TRANSICIONES } from '../src/pedidos/maquina-estados';

describe('Máquina de estados del pedido', () => {
  it('es la tabla del contrato v0.4.0', () => {
    expect(TRANSICIONES).toEqual({
      CREADO: ['PENDIENTE_PAGO', 'CANCELADO'],
      PENDIENTE_PAGO: ['CONFIRMADO', 'CANCELADO'],
      CONFIRMADO: ['EN_PREPARACION', 'CANCELADO'],
      EN_PREPARACION: ['LISTO_PARA_RETIRO'],
      LISTO_PARA_RETIRO: ['EN_CAMINO'],
      EN_CAMINO: ['ENTREGADO'],
      ENTREGADO: [],
      CANCELADO: [],
    });
  });

  it('cubre todos los estados de la base, y cada uno es un EstadoPedido del contrato', () => {
    const contrato = contratoApi('pedidos.openapi.yaml');
    expect([...ESTADOS].sort()).toEqual(Object.values(EstadoPedido).sort());
    for (const estado of ESTADOS) expect(contrato.validar('EstadoPedido', estado)).toEqual({ ok: true });
    expect(contrato.validar('EstadoPedido', 'PERDIDO').ok).toBe(false);
  });

  it('permite el camino feliz completo, paso a paso', () => {
    const camino = ['CREADO', 'PENDIENTE_PAGO', 'CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO', 'ENTREGADO'] as const;
    for (let i = 1; i < camino.length; i++) expect(puedePasar(camino[i - 1], camino[i])).toBe(true);
  });

  it('nunca deja saltarse un color del semáforo', () => {
    expect(puedePasar('CONFIRMADO', 'LISTO_PARA_RETIRO')).toBe(false);
    expect(puedePasar('EN_PREPARACION', 'EN_CAMINO')).toBe(false);
    expect(puedePasar('LISTO_PARA_RETIRO', 'ENTREGADO')).toBe(false);
    expect(puedePasar('CREADO', 'CONFIRMADO')).toBe(false);
  });

  it('nunca deja volver atrás ni repetir el mismo estado', () => {
    expect(puedePasar('EN_PREPARACION', 'CONFIRMADO')).toBe(false);
    expect(puedePasar('EN_CAMINO', 'LISTO_PARA_RETIRO')).toBe(false);
    expect(puedePasar('CONFIRMADO', 'CONFIRMADO')).toBe(false);
  });

  it('una vez que el pedido está en preparación ya no se puede cancelar', () => {
    for (const estado of ['EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO'] as const) {
      expect(puedePasar(estado, 'CANCELADO')).toBe(false);
    }
  });

  it('ENTREGADO y CANCELADO son finales', () => {
    expect(ESTADOS_FINALES).toEqual(['ENTREGADO', 'CANCELADO']);
    for (const destino of ESTADOS) {
      expect(puedePasar('ENTREGADO', destino)).toBe(false);
      expect(puedePasar('CANCELADO', destino)).toBe(false);
    }
  });

  it('origenesDe dice desde dónde se puede llegar a cada estado (para el WHERE de cada cambio)', () => {
    expect(origenesDe('CANCELADO')).toEqual(['CREADO', 'PENDIENTE_PAGO', 'CONFIRMADO']);
    expect(origenesDe('EN_CAMINO')).toEqual(['LISTO_PARA_RETIRO']);
    expect(origenesDe('CREADO')).toEqual([]);
  });
});
