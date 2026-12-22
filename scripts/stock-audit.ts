/**
 * Auditoría de stock en modo dry-run (solo lectura) entre Odoo y WooCommerce (ADR-0020).
 * Lista ubicaciones internas de Odoo, resume `free_qty` y, opcionalmente, cruza contra WooCommerce
 * sin modificar ningún stock ni avanzar el cursor de sincronización.
 *
 * Uso:
 *   npx tsx scripts/stock-audit.ts --odoo-only
 *   npx tsx scripts/stock-audit.ts --location-id 6 --odoo-only --format md --out stock.md
 *   npx tsx scripts/stock-audit.ts --woo-input woo-stock.json --format csv --out diff.csv
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  buildStockAuditReport,
  formatStockAuditCsv,
  formatStockAuditMarkdown,
  formatStockAuditText,
  type OdooLocationSummary,
  type OdooStockRow,
  type WooStockRow,
} from '../src/reports/stock-audit.js';
import { odooFromEnv, wooClientFromEnv } from './lib/env.js';

type OutputFormat = 'text' | 'md' | 'csv' | 'json';

export interface StockAuditCliOptions {
  locationId?: number;
  odooOnly: boolean;
  wooInput?: string;
  format: OutputFormat;
  out?: string;
}

export function parseStockAuditArgs(argv: string[]): StockAuditCliOptions {
  let locationId: number | undefined;
  let odooOnly = false;
  let wooInput: string | undefined;
  let format: OutputFormat = 'text';
  let out: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--location-id') {
      const raw = argv[++i] ?? '';
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`--location-id inválido: "${raw}"`);
      }
      locationId = parsed;
    } else if (arg === '--odoo-only') {
      odooOnly = true;
    } else if (arg === '--woo-input') {
      wooInput = argv[++i];
    } else if (arg === '--format') {
      const f = (argv[++i] ?? '').toLowerCase();
      if (f !== 'text' && f !== 'md' && f !== 'csv' && f !== 'json') {
        throw new Error(`Formato inválido "${f}". Usa: text, md, csv o json`);
      }
      format = f;
    } else if (arg === '--out') {
      out = argv[++i];
    } else if (arg?.startsWith('--')) {
      throw new Error(`Opción desconocida: ${arg}`);
    }
  }

  return { locationId, odooOnly, wooInput, format, out };
}

interface RawOdooLocation {
  id: number;
  complete_name: string;
  warehouse_id: [number, string] | false;
}

interface RawOdooQuant {
  location_id: [number, string];
  product_id: [number, string];
  quantity: number;
  reserved_quantity: number;
}

interface RawOdooProduct {
  id: number;
  default_code: string | false;
  name: string;
  free_qty: number;
  qty_available: number;
}

async function fetchOdooStock(locationId?: number): Promise<{
  locations: OdooLocationSummary[];
  odooRows: OdooStockRow[];
}> {
  const { odoo } = odooFromEnv();

  const rawLocations = await odoo.call<RawOdooLocation[]>('stock.location', 'search_read', {
    domain: [['usage', '=', 'internal']],
    fields: ['id', 'complete_name', 'warehouse_id'],
  });

  const quants = await odoo.call<RawOdooQuant[]>('stock.quant', 'search_read', {
    domain: [['location_id.usage', '=', 'internal']],
    fields: ['location_id', 'product_id', 'quantity', 'reserved_quantity'],
  });

  const locStats = new Map<
    number,
    {
      quantCount: number;
      positiveProducts: Set<number>;
      negativeProducts: Set<number>;
      units: number;
    }
  >();
  for (const loc of rawLocations) {
    locStats.set(loc.id, {
      quantCount: 0,
      positiveProducts: new Set(),
      negativeProducts: new Set(),
      units: 0,
    });
  }
  for (const q of quants) {
    const locId = q.location_id[0];
    const prodId = q.product_id[0];
    const free = (q.quantity ?? 0) - (q.reserved_quantity ?? 0);
    const st = locStats.get(locId);
    if (!st) continue;
    st.quantCount += 1;
    st.units = Math.round((st.units + free) * 100) / 100;
    if (free > 0) st.positiveProducts.add(prodId);
    else if (free < 0) st.negativeProducts.add(prodId);
  }

  const locations: OdooLocationSummary[] = rawLocations.map((loc) => {
    const st = locStats.get(loc.id);
    return {
      id: loc.id,
      completeName: loc.complete_name,
      warehouseName: loc.warehouse_id ? loc.warehouse_id[1] : '—',
      quantCount: st?.quantCount ?? 0,
      positiveSkus: st?.positiveProducts.size ?? 0,
      negativeSkus: st?.negativeProducts.size ?? 0,
      totalUnits: st?.units ?? 0,
    };
  });

  const context = locationId ? { location: locationId } : undefined;
  const products = await odoo.call<RawOdooProduct[]>('product.product', 'search_read', {
    domain: [
      ['active', '=', true],
      ['default_code', '!=', false],
      ['type', '=', 'consu'],
    ],
    fields: ['id', 'default_code', 'name', 'free_qty', 'qty_available'],
    ...(context ? { context } : {}),
  });

  const odooRows: OdooStockRow[] = products
    .filter((p): p is RawOdooProduct & { default_code: string } => Boolean(p.default_code))
    .map((p) => ({
      sku: p.default_code,
      name: p.name,
      freeQty: Number(p.free_qty) || 0,
      qtyAvailable: Number(p.qty_available) || 0,
    }));

  return { locations, odooRows };
}

async function fetchWooStock(odooRows: OdooStockRow[], wooInput?: string): Promise<WooStockRow[]> {
  if (wooInput) {
    return JSON.parse(readFileSync(wooInput, 'utf8')) as WooStockRow[];
  }
  const woo = wooClientFromEnv();
  const rows: WooStockRow[] = [];
  for (const row of odooRows) {
    const found = await woo.findProductBySku(row.sku);
    if (!found) continue;
    rows.push({
      sku: row.sku,
      id: found.id,
      parentId: found.parentId,
      manageStock: true,
      stockQuantity: null,
    });
  }
  return rows;
}

async function main(): Promise<void> {
  const opts = parseStockAuditArgs(process.argv.slice(2));
  const { locations, odooRows } = await fetchOdooStock(opts.locationId);
  const wooRows = opts.odooOnly ? undefined : await fetchWooStock(odooRows, opts.wooInput);
  const report = buildStockAuditReport({
    odooRows,
    wooRows,
    locations,
    locationId: opts.locationId,
  });

  let rendered: string;
  switch (opts.format) {
    case 'md':
      rendered = formatStockAuditMarkdown(report);
      break;
    case 'csv':
      rendered = formatStockAuditCsv(report);
      break;
    case 'json':
      rendered = JSON.stringify(report, null, 2);
      break;
    default:
      rendered = formatStockAuditText(report);
      break;
  }

  if (opts.out) {
    writeFileSync(opts.out, `${rendered}\n`, 'utf8');
    console.log(
      `Auditoría de stock guardada en ${opts.out} (${report.totals.odooSkus} SKUs Odoo, ${report.locations.length} ubicaciones).`,
    );
  } else {
    console.log(rendered);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
