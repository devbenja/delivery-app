import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // SWC compila los decoradores de NestJS con metadata (esbuild, el compilador por defecto de Vitest, no puede).
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    include: ['test/**/*.spec.ts'],
    // Levanta Redis y RabbitMQ desechables una sola vez para todos los archivos de test.
    globalSetup: ['test/support/global-setup.ts'],
    // Los archivos comparten el Redis y el RabbitMQ: se ejecutan en serie.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
