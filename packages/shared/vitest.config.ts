import { defineConfig } from 'vitest/config';

// Tests unitarios de las piezas comunes (sin contenedores).
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
