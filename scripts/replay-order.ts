/**
 * Reejecuta uno o varios pedidos reales de WooCommerce contra Odoo (ADR-0016 y ADR-0027).
 *
 *   npx tsx scripts/replay-order.ts --dry-run 57326 57327
 *   npx tsx scripts/replay-order.ts --dry-run --from 2026-11-01 --to 2026-12-01
 *   npx tsx scripts/replay-order.ts --apply 57326
 *
 * Por defecto corre en `--dry-run`: usa `DryRunTransport`, `DryRunIdMap` y `DryRunTarget`
 * para leer de verdad en WooCommerce y Odoo sin escribir nada en ninguno de los dos.
 * Pasa `--apply` para sincronizar de verdad y guardar `_odoo_id` en WooCommerce.
 */
import { odooFromEnv, syncOptionsFromEnv, wooClientFromEnv } from './lib/env.js';
import { formatReplayReport, parseReplayArgs, replayOrders } from './lib/replay.js';

const args = parseReplayArgs(process.argv.slice(2));
const woo = wooClientFromEnv();
const { odoo } = odooFromEnv();
const { mapperOptions, adapterOptions, syncStatuses } = syncOptionsFromEnv();

const rawOrders: unknown[] =
  args.source.kind === 'ids'
    ? await Promise.all(args.source.orderIds.map((id) => woo.getOrder(id)))
    : await woo.listOrders({
        after: `${args.source.after}T00:00:00`,
        before: `${args.source.before}T00:00:00`,
      });

const summary = await replayOrders({
  rawOrders,
  odoo,
  wooWriter: woo,
  mapperOptions,
  adapterOptions,
  syncStatuses,
  dryRun: args.dryRun,
});

console.log(formatReplayReport(summary));
if (summary.errors > 0) {
  process.exitCode = 1;
}
