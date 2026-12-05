import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // SWC compila los decoradores de NestJS con metadata (esbuild, el compilador por defecto de Vitest, no puede).
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    include: ['test/**/*.spec.ts'],
    // Sin contenedores: los servicios de atrás se reemplazan por servidores falsos (stubs) en memoria.
    testTimeout: 15_000,
  },
});
