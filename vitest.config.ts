import { defineConfig } from 'vitest/config';

/**
 * Tres suites separadas por `--mode`:
 *  - (por defecto) `npm test`: unitarios, sin red ni BD.
 *  - `npm run test:int` (--mode integration): MariaDB de `docker compose`, en una BD aparte.
 *  - `npm run test:odoo` (--mode contract): Odoo real; ver PLAN-PRUEBAS §8 antes de usarlo.
 */
const suites = {
  integration: ['test/integration/**/*.int.test.ts'],
  contract: ['test/contract/**/*.contract.test.ts'],
} as const;

export default defineConfig(({ mode }) => {
  const suite = suites[mode as keyof typeof suites];
  return {
    test: {
      include: suite ? [...suite] : ['test/**/*.test.ts'],
      exclude: [
        'node_modules/**',
        '.claude/**',
        ...(suite ? [] : ['test/integration/**', 'test/contract/**']),
      ],
      // La BD es compartida: los archivos de integración no corren en paralelo.
      fileParallelism: !suite,
      testTimeout: suite ? 30_000 : 5_000,
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts'],
        // Los cubren la integración con MariaDB y la prueba de humo, no los unitarios.
        exclude: ['src/server.ts', 'src/container.ts', 'src/db/**'],
        reporter: ['text', 'html'],
      },
    },
  };
});
