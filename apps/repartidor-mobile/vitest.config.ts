import { defineConfig } from 'vitest/config';

// Tests de la lógica de la app (sin pantallas): corren en Node, sin celular ni emulador.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
