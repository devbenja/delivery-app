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
    // Levanta un Postgres desechable una sola vez para toda la suite.
    globalSetup: ['test/support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
