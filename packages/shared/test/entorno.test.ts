// Validación de la configuración al arrancar: en producción no hay valores "por defecto" que valgan.
import { describe, expect, it } from 'vitest';
import { validarEntorno } from '../src';

const OBLIGATORIAS = ['DATABASE_URL', 'RABBITMQ_URL'];

describe('validarEntorno', () => {
  it('en desarrollo no exige nada: los servicios usan sus valores locales', () => {
    expect(() => validarEntorno('pedidos', {}, OBLIGATORIAS)).not.toThrow();
  });

  it('en producción lista TODAS las variables que faltan de una vez', () => {
    expect(() => validarEntorno('pedidos', { NODE_ENV: 'production' }, OBLIGATORIAS)).toThrow(
      /pedidos.*DATABASE_URL.*RABBITMQ_URL/s,
    );
  });

  it('en producción una variable vacía cuenta como faltante', () => {
    expect(() =>
      validarEntorno('pedidos', { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:x@db/d', RABBITMQ_URL: '  ' }, OBLIGATORIAS),
    ).toThrow(/RABBITMQ_URL/);
  });

  it('en producción rechaza las contraseñas de desarrollo del repositorio', () => {
    const env = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://delivery_admin:delivery_secret_2026@postgres:5432/delivery_db',
      RABBITMQ_URL: 'amqp://guest:guest@rabbitmq:5672',
    };
    let mensaje = '';
    try {
      validarEntorno('pedidos', env, OBLIGATORIAS);
    } catch (e) {
      mensaje = (e as Error).message;
    }
    expect(mensaje).toMatch(/DATABASE_URL/);
    expect(mensaje).toMatch(/RABBITMQ_URL/);
    // El mensaje nombra la variable, nunca muestra su valor (iría a los logs).
    expect(mensaje).not.toContain('delivery_secret_2026');
    expect(mensaje).not.toContain('guest:guest');
  });

  it('en producción acepta una configuración completa y propia', () => {
    const env = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://pedidos:Zq8v1-larga@postgres:5432/delivery_db?schema=pedidos',
      RABBITMQ_URL: 'amqp://delivery:Kp3w9-larga@rabbitmq:5672',
    };
    expect(() => validarEntorno('pedidos', env, OBLIGATORIAS)).not.toThrow();
  });
});
