// Chequeos de salud (contracts/api/salud.openapi.yaml): la lógica pura, sin Nest ni contenedores.
import { describe, expect, it } from 'vitest';
import { contratoApi, revisarSalud, type Chequeo } from '../src';

const api = contratoApi('salud.openapi.yaml');

const sano = (nombre: string): Chequeo => ({ nombre, probar: async () => undefined });
const roto = (nombre: string): Chequeo => ({
  nombre,
  probar: async () => {
    throw new Error('ECONNREFUSED 10.0.0.7:5432 (dirección interna que no debe salir)');
  },
});
const colgado = (nombre: string): Chequeo => ({ nombre, probar: () => new Promise(() => undefined) });

describe('revisarSalud', () => {
  it('OK cuando todas las dependencias responden', async () => {
    const r = await revisarSalud('pedidos', [sano('postgres'), sano('rabbitmq')]);
    expect(r.estado).toBe('OK');
    expect(r.servicio).toBe('pedidos');
    expect(Object.keys(r.dependencias)).toEqual(['postgres', 'rabbitmq']);
    expect(r.dependencias.postgres.estado).toBe('OK');
    expect(api.validar('EstadoListo', r)).toEqual({ ok: true });
  });

  it('FALLA si una dependencia lanza error, sin filtrar el detalle en la respuesta', async () => {
    const errores: string[] = [];
    const r = await revisarSalud('pedidos', [roto('postgres'), sano('rabbitmq')], {
      alFallar: (nombre, e) => errores.push(`${nombre}: ${(e as Error).message}`),
    });
    expect(r.estado).toBe('FALLA');
    expect(r.dependencias.postgres.estado).toBe('FALLA');
    expect(r.dependencias.rabbitmq.estado).toBe('OK');
    expect(JSON.stringify(r)).not.toContain('10.0.0.7');
    expect(errores).toEqual(['postgres: ECONNREFUSED 10.0.0.7:5432 (dirección interna que no debe salir)']);
    expect(api.validar('EstadoListo', r)).toEqual({ ok: true });
  });

  it('FALLA si una dependencia no contesta dentro del plazo', async () => {
    const inicio = Date.now();
    const r = await revisarSalud('despacho', [colgado('redis')], { plazoMs: 50 });
    expect(Date.now() - inicio).toBeLessThan(1000);
    expect(r.estado).toBe('FALLA');
    expect(r.dependencias.redis.ms).toBeGreaterThanOrEqual(40);
  });

  it('revisa las dependencias en paralelo, no una tras otra', async () => {
    const inicio = Date.now();
    await revisarSalud('catalogo', [colgado('postgres'), colgado('redis'), colgado('rabbitmq')], { plazoMs: 100 });
    expect(Date.now() - inicio).toBeLessThan(250);
  });
});
