// La nota que viaja con un mensaje a la DLQ (contracts/events/operaciones.asyncapi.yaml, HeadersMensajeFallido).
import { describe, expect, it } from 'vitest';
import { contratoEventos, headersDeFalla, MAX_ERROR_DLQ, MOTIVOS_FALLA } from '../src';

describe('headersDeFalla', () => {
  const ahora = new Date('2026-12-07T15:00:00.000Z');
  const contrato = contratoEventos('operaciones.asyncapi.yaml');

  it('arma una nota que cumple el contrato y conserva el traceparent', () => {
    const h = headersDeFalla({ traceparent: '00-abc-def-01' }, { motivo: 'FUERA_DE_CONTRATO', error: 'falta pedido_id', cola: 'pedidos.saga', intentos: 1, ahora });

    expect(contrato.validar('HeadersMensajeFallido', h)).toEqual({ ok: true });
    expect(h).toEqual({
      traceparent: '00-abc-def-01',
      'x-motivo': 'FUERA_DE_CONTRATO',
      'x-error': 'falta pedido_id',
      'x-cola-origen': 'pedidos.saga',
      'x-fallo-en': '2026-12-07T15:00:00.000Z',
      'x-intentos': 1,
    });
  });

  it('quita los headers del broker y reemplaza el x-intentos del reintento', () => {
    const h = headersDeFalla(
      { 'x-death': [{}], 'x-first-death-queue': 'q', 'x-first-death-reason': 'expired', 'x-first-death-exchange': '', 'x-intentos': 2 },
      { motivo: 'REINTENTOS_AGOTADOS', error: 'timeout', cola: 'c', intentos: 3, ahora },
    );

    expect(Object.keys(h).filter((k) => k.startsWith('x-death') || k.startsWith('x-first'))).toEqual([]);
    expect(h['x-intentos']).toBe(3);
  });

  it(`recorta x-error a ${MAX_ERROR_DLQ} caracteres`, () => {
    const h = headersDeFalla(undefined, { motivo: 'JSON_INVALIDO', error: 'x'.repeat(5000), cola: 'c', intentos: 1, ahora });
    expect((h['x-error'] as string).length).toBe(MAX_ERROR_DLQ);
    expect(contrato.validar('HeadersMensajeFallido', h)).toEqual({ ok: true });
  });

  it('los motivos coinciden con el enum del contrato', () => {
    for (const m of MOTIVOS_FALLA) expect(contrato.validar('MotivoFalla', m)).toEqual({ ok: true });
  });
});
