// Qué pantalla mostrar según el estado del pedido (la saga) y los textos para el cliente.
import { BARRIOS_MANAGUA, formatearPrecio, IntentoDePago, nuevaClave, pantallaDelPedido, pasoDelPedido, PASOS_DEL_PEDIDO, textoMotivo, textoRechazo, TARJETAS_DE_PRUEBA } from '../src/pedido-flujo';

describe('flujo del pedido', () => {
  it('cada estado de la saga lleva a su pantalla', () => {
    expect(pantallaDelPedido('CREADO')).toBe('reservando');
    expect(pantallaDelPedido('PENDIENTE_PAGO')).toBe('pagar');
    expect(pantallaDelPedido('CONFIRMADO')).toBe('seguimiento');
    expect(pantallaDelPedido('EN_CAMINO')).toBe('seguimiento');
    expect(pantallaDelPedido('ENTREGADO')).toBe('seguimiento');
    expect(pantallaDelPedido('CANCELADO')).toBe('cancelado');
  });

  it('explica cada motivo de cancelación en palabras del cliente', () => {
    for (const m of ['SIN_STOCK', 'PRODUCTO_NO_ENCONTRADO', 'PRECIO_DISTINTO', 'CANCELADO_POR_CLIENTE', 'PAGO_VENCIDO'] as const) {
      expect(textoMotivo(m)).toMatch(/\w{4,}/);
    }
    expect(textoMotivo('SIN_STOCK')).toMatch(/agot/i);
    expect(textoMotivo(null)).toMatch(/cancel/i);
    // Fase 11: si el comercio lo rechaza ya está pagado, así que hay que decir que se devuelve el dinero.
    expect(textoMotivo('RECHAZADO_POR_COMERCIO')).toMatch(/devol/i);
  });

  it('explica los rechazos de tarjeta', () => {
    expect(textoRechazo('FONDOS_INSUFICIENTES')).toMatch(/fondos/i);
    expect(textoRechazo('TARJETA_VENCIDA')).toMatch(/vencid/i);
    expect(textoRechazo(null)).toMatch(/rechaz/i);
  });

  it('montos en córdobas con formato de Nicaragua', () => {
    expect(formatearPrecio(145050)).toBe('C$1,450.50');
  });

  it('los barrios de entrega son de Managua y las tarjetas cumplen el patrón del contrato', () => {
    expect(BARRIOS_MANAGUA.length).toBeGreaterThanOrEqual(3);
    for (const b of BARRIOS_MANAGUA) {
      expect(b.lat).toBeGreaterThan(12.0);
      expect(b.lat).toBeLessThan(12.25);
      expect(b.lng).toBeGreaterThan(-86.4);
      expect(b.lng).toBeLessThan(-86.1);
    }
    for (const t of TARJETAS_DE_PRUEBA) expect(t.token).toMatch(/^tok_[a-z0-9_]{3,60}$/);
    expect(TARJETAS_DE_PRUEBA.some((t) => t.token === 'tok_fondos_insuficientes')).toBe(true);
  });
});

describe('intento de pago (Idempotency-Key)', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('reintentar el mismo intento repite la clave; otra tarjeta o un intento terminado usan otra', () => {
    const intento = new IntentoDePago();
    const primera = intento.clavePara('tok_visa_aprobada');
    expect(primera).toMatch(UUID);
    expect(intento.clavePara('tok_visa_aprobada')).toBe(primera);

    const otraTarjeta = intento.clavePara('tok_mastercard_aprobada');
    expect(otraTarjeta).not.toBe(primera);

    intento.terminado();
    expect(intento.clavePara('tok_mastercard_aprobada')).not.toBe(otraTarjeta);
  });

  it('nuevaClave da un UUID v4 también sin crypto.randomUUID', () => {
    vi.stubGlobal('crypto', undefined);
    try {
      expect(nuevaClave()).toMatch(UUID);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('pasoDelPedido', () => {
  it('ubica cada estado en una de las cuatro etapas que ve el cliente', () => {
    expect(PASOS_DEL_PEDIDO).toEqual(['Reserva', 'Pago', 'Cocina', 'En camino']);
    expect(pasoDelPedido('CREADO')).toBe(0);
    expect(pasoDelPedido('PENDIENTE_PAGO')).toBe(1);
    expect(pasoDelPedido('CONFIRMADO')).toBe(2);
    expect(pasoDelPedido('EN_PREPARACION')).toBe(2);
    expect(pasoDelPedido('LISTO_PARA_RETIRO')).toBe(2);
    expect(pasoDelPedido('EN_CAMINO')).toBe(3);
    expect(pasoDelPedido('ENTREGADO')).toBe(3);
  });

  it('un pedido cancelado no está en ninguna etapa', () => {
    expect(pasoDelPedido('CANCELADO')).toBe(-1);
  });
});
