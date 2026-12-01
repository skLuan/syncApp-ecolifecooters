import { defineConfig } from 'vitest/config';

/**
 * `npm test` corre solo los tests unitarios: sin red ni BD.
 * Las suites de integración (MariaDB) y de contrato (Odoo real) tienen su propio script.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**', 'test/contract/**', 'node_modules/**', '.claude/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Los cubren la integración con MariaDB y la prueba de humo, no los unitarios.
      exclude: ['src/server.ts', 'src/container.ts', 'src/db/**'],
      reporter: ['text', 'html'],
    },
  },
});
