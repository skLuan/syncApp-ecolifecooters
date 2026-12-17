/**
 * Reparación única de direcciones vacías en contactos existentes de Odoo (ADR-0026).
 *
 *   npx tsx scripts/backfill-partner-addresses.ts [--dry-run | --apply] [desde] [hasta]
 *
 * Por defecto corre en `--dry-run` (ADR-0027): lee de WooCommerce y Odoo con `DryRunTransport`
 * y lista qué campos se completarían, sin escribir nada. Pasa `--apply` para escribir de verdad.
 *
 * RGPD: nunca imprime nombres, emails, teléfonos ni calles; solo IDs, nombres de campo y totales.
 */
import {
  backfillPartnerAddresses,
  formatBackfillReport,
  parseBackfillArgs,
} from './lib/backfill.js';
import { odooFromEnv, wooClientFromEnv } from './lib/env.js';

const args = parseBackfillArgs(process.argv.slice(2));
const woo = wooClientFromEnv();
const { odoo } = odooFromEnv();

const rawOrders = await woo.listOrders({
  after: `${args.after}T00:00:00`,
  before: `${args.before}T00:00:00`,
});

const summary = await backfillPartnerAddresses({
  odoo,
  rawOrders,
  dryRun: args.dryRun,
});

console.log(formatBackfillReport(summary, { after: args.after, before: args.before }));
if (summary.errors.length > 0) {
  process.exitCode = 1;
}
