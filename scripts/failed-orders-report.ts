/**
 * Informe SIN datos personales de pedidos fallidos, cancelados y rechazos de ViaBill (ADR-0022).
 * Solo lectura (GET a WooCommerce). Nunca escribe ni muestra PII.
 *
 * Uso:
 *   npx tsx scripts/failed-orders-report.ts 2026-11-01 2026-12-21
 *   npx tsx scripts/failed-orders-report.ts --from 2026-11-01 --to 2026-12-21 --format md --out informe.md
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildFailedOrdersReport,
  formatFailedOrdersCsv,
  formatFailedOrdersMarkdown,
  formatFailedOrdersText,
  type RawReportOrder,
} from '../src/reports/failed-orders.js';
import { wooClientFromEnv } from './lib/env.js';

type OutputFormat = 'text' | 'md' | 'csv' | 'json';

interface CliOptions {
  from: string;
  to: string;
  format: OutputFormat;
  out?: string;
  input?: string;
}

export function parseFailedReportArgs(argv: string[]): CliOptions {
  const positionals: string[] = [];
  let from: string | undefined;
  let to: string | undefined;
  let format: OutputFormat = 'text';
  let out: string | undefined;
  let input: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--from') {
      from = argv[++i];
    } else if (arg === '--to') {
      to = argv[++i];
    } else if (arg === '--format') {
      const f = (argv[++i] ?? '').toLowerCase();
      if (f !== 'text' && f !== 'md' && f !== 'csv' && f !== 'json') {
        throw new Error(`Formato inválido "${f}". Usa: text, md, csv o json`);
      }
      format = f;
    } else if (arg === '--out') {
      out = argv[++i];
    } else if (arg === '--input') {
      input = argv[++i];
    } else if (arg?.startsWith('--')) {
      throw new Error(`Opción desconocida: ${arg}`);
    } else if (arg) {
      positionals.push(arg);
    }
  }

  return {
    from: from ?? positionals[0] ?? '2026-11-01',
    to: to ?? positionals[1] ?? new Date().toISOString().slice(0, 10),
    format,
    out,
    input,
  };
}

function loadOrdersFromInput(inputPath: string): RawReportOrder[] {
  const st = statSync(inputPath);
  if (st.isDirectory()) {
    return readdirSync(inputPath)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(inputPath, f), 'utf8')) as RawReportOrder);
  }
  const parsed = JSON.parse(readFileSync(inputPath, 'utf8')) as RawReportOrder | RawReportOrder[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function main(): Promise<void> {
  const opts = parseFailedReportArgs(process.argv.slice(2));
  const orders = opts.input
    ? loadOrdersFromInput(opts.input)
    : ((await wooClientFromEnv().listOrders({
        after: `${opts.from}T00:00:00`,
        before: `${opts.to}T00:00:00`,
      })) as RawReportOrder[]);

  const report = buildFailedOrdersReport(orders, { from: opts.from, to: opts.to });

  let rendered: string;
  switch (opts.format) {
    case 'md':
      rendered = formatFailedOrdersMarkdown(report);
      break;
    case 'csv':
      rendered = formatFailedOrdersCsv(report);
      break;
    case 'json':
      rendered = JSON.stringify(report, null, 2);
      break;
    default:
      rendered = formatFailedOrdersText(report);
      break;
  }

  if (opts.out) {
    writeFileSync(opts.out, `${rendered}\n`, 'utf8');
    console.log(`Informe guardado en ${opts.out} (${orders.length} pedidos analizados, sin PII).`);
  } else {
    console.log(rendered);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
