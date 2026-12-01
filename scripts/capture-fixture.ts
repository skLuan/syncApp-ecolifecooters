/**
 * Descarga pedidos reales de WooCommerce (solo GET), los anonimiza y los guarda como fixtures.
 *
 *   npx tsx scripts/capture-fixture.ts <id>:<caso> [<id>:<caso> ...]
 *   npx tsx scripts/capture-fixture.ts 57330:viabill-cancelado 57038:stripe-completado
 *
 * Escribe test/fixtures/woo/<caso>.json. NUNCA imprime datos personales: si tras anonimizar
 * queda alguno en el fixture, aborta sin escribir y solo dice cuántos.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { anonymizeWooOrder, leakedValues } from './lib/anonymize.js';
import { wooClientFromEnv } from './lib/env.js';

const args = process.argv.slice(2);
if (args.length === 0 || args.some((a) => !/^\d+:[a-z0-9-]+$/.test(a))) {
  console.error('Uso: npx tsx scripts/capture-fixture.ts <id>:<caso> [...]');
  process.exit(1);
}

const woo = wooClientFromEnv();
const dir = 'test/fixtures/woo';
mkdirSync(dir, { recursive: true });

let n = 0;
for (const arg of args) {
  n++;
  const [id, name] = arg.split(':') as [string, string];
  const raw = (await woo.getOrder(id)) as Record<string, unknown>;
  const fixture = anonymizeWooOrder(raw, n);
  const leaked = leakedValues(raw, fixture);
  if (leaked.length) {
    console.error(
      `✗ ${name}: ${leaked.length} valor(es) personal(es) sin anonimizar. No se escribe.`,
    );
    process.exitCode = 1;
    continue;
  }
  writeFileSync(`${dir}/${name}.json`, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(
    `✓ ${name}.json (${raw.status}, ${raw.payment_method}, ${(raw.line_items as unknown[]).length} línea(s))`,
  );
}
