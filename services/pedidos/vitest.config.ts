import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // SWC compila los decoradores de NestJS con metadata (esbuild, el compilador por defecto de Vitest, no puede).
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    // Los logs JSON de cada solicitud ensucian la salida de los tests: solo avisos y errores.
    env: { LOG_LEVEL: 'warn' },
    include: ['test/**/*.spec.ts'],
    // Levanta Postgres y RabbitMQ desechables una sola vez para todos los archivos de test.
    globalSetup: ['test/support/global-setup.ts'],
    // Los archivos comparten la base de datos (y uno renombra una tabla a propósito): se ejecutan en serie.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
