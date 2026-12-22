/**
 * Auditoría de solo lectura (dry-run) del stock entre Odoo y WooCommerce (ADR-0020).
 * Sirve para validar ubicaciones internas (`ODOO_STOCK_LOCATION_ID`) y diferencias de `free_qty`
 * antes de activar `STOCK_SYNC_ENABLED=true`. Nunca modifica stock ni precios.
 */

export interface OdooLocationSummary {
  id: number;
  completeName: string;
  warehouseName: string;
  quantCount: number;
  positiveSkus: number;
  negativeSkus: number;
  totalUnits: number;
}

export interface OdooStockRow {
  sku: string;
  name: string;
  freeQty: number;
  qtyAvailable: number;
}

export interface WooStockRow {
  sku: string;
  id: number;
  parentId?: number;
  manageStock: boolean;
  stockQuantity: number | null;
  stockStatus?: string;
}

export type StockAuditStatus =
  | 'in_sync'
  | 'mismatch'
  | 'unmanaged_in_woo'
  | 'not_in_woo'
  | 'not_in_odoo'
  | 'odoo_only';

export interface StockComparisonRow {
  sku: string;
  name: string;
  odooFreeQty: number | null;
  /** Misma regla que `OdooAdapter.fetchStockChanges`: `Math.max(0, Math.floor(freeQty))`. */
  odooPublishQty: number | null;
  wooStockQty: number | null;
  wooManageStock: boolean | null;
  /** `odooPublishQty - wooStockQty` cuando ambos existen y Woo gestiona stock. */
  delta: number | null;
  status: StockAuditStatus;
}

export interface StockAuditReport {
  mode: 'compare' | 'odoo_only';
  locationId: number | null;
  locations: OdooLocationSummary[];
  totals: {
    odooSkus: number;
    odooPositiveSkus: number;
    odooZeroSkus: number;
    odooNegativeSkus: number;
    odooTotalFreeUnits: number;
    wooSkus: number;
    inSync: number;
    mismatch: number;
    unmanagedInWoo: number;
    notInWoo: number;
    notInOdoo: number;
  };
  /** SKUs con `free_qty < 0` en Odoo (indican ventas/salidas sin regularizar inventario). */
  negativeInOdoo: OdooStockRow[];
  /** Filas con diferencias o incidencias, ordenadas por mayor desvío absoluto. */
  rows: StockComparisonRow[];
}

/** Regla de publicación idéntica a `OdooAdapter.fetchStockChanges`. */
export function toPublishableQty(freeQty: number): number {
  return Math.max(0, Math.floor(freeQty));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildStockAuditReport(input: {
  odooRows: OdooStockRow[];
  wooRows?: WooStockRow[];
  locations: OdooLocationSummary[];
  locationId?: number;
}): StockAuditReport {
  const mode: 'compare' | 'odoo_only' = input.wooRows ? 'compare' : 'odoo_only';
  const odooBySku = new Map<string, OdooStockRow>();
  for (const row of input.odooRows) {
    const sku = row.sku.trim();
    if (!sku) continue;
    odooBySku.set(sku, { ...row, sku });
  }

  let odooPositiveSkus = 0;
  let odooZeroSkus = 0;
  let odooNegativeSkus = 0;
  let odooTotalFreeUnits = 0;
  const negativeInOdoo: OdooStockRow[] = [];

  for (const o of odooBySku.values()) {
    if (o.freeQty > 0) {
      odooPositiveSkus += 1;
      odooTotalFreeUnits = round2(odooTotalFreeUnits + o.freeQty);
    } else if (o.freeQty < 0) {
      odooNegativeSkus += 1;
      negativeInOdoo.push(o);
    } else {
      odooZeroSkus += 1;
    }
  }
  negativeInOdoo.sort((a, b) => a.freeQty - b.freeQty || a.sku.localeCompare(b.sku));

  const wooBySku = new Map<string, WooStockRow>();
  for (const row of input.wooRows ?? []) {
    const sku = row.sku.trim();
    if (!sku) continue;
    wooBySku.set(sku, { ...row, sku });
  }

  let inSync = 0;
  let mismatch = 0;
  let unmanagedInWoo = 0;
  let notInWoo = 0;
  let notInOdoo = 0;
  const rows: StockComparisonRow[] = [];

  if (mode === 'odoo_only') {
    for (const o of odooBySku.values()) {
      rows.push({
        sku: o.sku,
        name: o.name,
        odooFreeQty: round2(o.freeQty),
        odooPublishQty: toPublishableQty(o.freeQty),
        wooStockQty: null,
        wooManageStock: null,
        delta: null,
        status: 'odoo_only',
      });
    }
    rows.sort((a, b) => (b.odooFreeQty ?? 0) - (a.odooFreeQty ?? 0) || a.sku.localeCompare(b.sku));
  } else {
    const allSkus = new Set([...odooBySku.keys(), ...wooBySku.keys()]);
    for (const sku of allSkus) {
      const o = odooBySku.get(sku);
      const w = wooBySku.get(sku);

      if (o && !w) {
        notInWoo += 1;
        rows.push({
          sku,
          name: o.name,
          odooFreeQty: round2(o.freeQty),
          odooPublishQty: toPublishableQty(o.freeQty),
          wooStockQty: null,
          wooManageStock: null,
          delta: null,
          status: 'not_in_woo',
        });
        continue;
      }

      if (!o && w) {
        notInOdoo += 1;
        rows.push({
          sku,
          name: '',
          odooFreeQty: null,
          odooPublishQty: null,
          wooStockQty: w.stockQuantity,
          wooManageStock: w.manageStock,
          delta: null,
          status: 'not_in_odoo',
        });
        continue;
      }

      if (o && w) {
        const pub = toPublishableQty(o.freeQty);
        if (!w.manageStock || w.stockQuantity === null) {
          unmanagedInWoo += 1;
          rows.push({
            sku,
            name: o.name,
            odooFreeQty: round2(o.freeQty),
            odooPublishQty: pub,
            wooStockQty: w.stockQuantity,
            wooManageStock: w.manageStock,
            delta: null,
            status: 'unmanaged_in_woo',
          });
          continue;
        }

        const delta = pub - w.stockQuantity;
        if (delta === 0) {
          inSync += 1;
          rows.push({
            sku,
            name: o.name,
            odooFreeQty: round2(o.freeQty),
            odooPublishQty: pub,
            wooStockQty: w.stockQuantity,
            wooManageStock: true,
            delta: 0,
            status: 'in_sync',
          });
        } else {
          mismatch += 1;
          rows.push({
            sku,
            name: o.name,
            odooFreeQty: round2(o.freeQty),
            odooPublishQty: pub,
            wooStockQty: w.stockQuantity,
            wooManageStock: true,
            delta,
            status: 'mismatch',
          });
        }
      }
    }

    const priority: Record<StockAuditStatus, number> = {
      mismatch: 0,
      unmanaged_in_woo: 1,
      not_in_odoo: 2,
      not_in_woo: 3,
      in_sync: 4,
      odoo_only: 5,
    };
    rows.sort(
      (a, b) =>
        priority[a.status] - priority[b.status] ||
        Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) ||
        a.sku.localeCompare(b.sku),
    );
  }

  return {
    mode,
    locationId: input.locationId ?? null,
    locations: [...input.locations].sort((a, b) => a.id - b.id),
    totals: {
      odooSkus: odooBySku.size,
      odooPositiveSkus,
      odooZeroSkus,
      odooNegativeSkus,
      odooTotalFreeUnits,
      wooSkus: wooBySku.size,
      inSync,
      mismatch,
      unmanagedInWoo,
      notInWoo,
      notInOdoo,
    },
    negativeInOdoo,
    rows,
  };
}

export function formatStockAuditText(r: StockAuditReport, maxRows = 25): string {
  const lines: string[] = [];
  lines.push('Auditoría de stock Odoo ↔ WooCommerce (ADR-0020) · DRY-RUN (solo lectura)');
  lines.push(
    `Modo: ${r.mode === 'compare' ? 'comparación Odoo vs WooCommerce' : 'solo Odoo'} · Ubicación: ${r.locationId ?? 'todas las internas'}`,
  );
  lines.push('');
  lines.push('Ubicaciones internas en Odoo');
  for (const loc of r.locations) {
    lines.push(
      `  #${String(loc.id).padEnd(3)} ${loc.completeName.padEnd(40)} quants=${String(loc.quantCount).padStart(4)}  skus>0=${String(loc.positiveSkus).padStart(4)}  skus<0=${String(loc.negativeSkus).padStart(3)}  uds=${loc.totalUnits}`,
    );
  }

  lines.push('\nResumen Odoo (SKU con Referencia interna)');
  lines.push(
    `  Total SKUs: ${r.totals.odooSkus} · con stock >0: ${r.totals.odooPositiveSkus} (${r.totals.odooTotalFreeUnits} uds) · en 0: ${r.totals.odooZeroSkus} · negativos (<0): ${r.totals.odooNegativeSkus}`,
  );

  if (r.mode === 'compare') {
    lines.push('\nCruce Odoo vs WooCommerce');
    lines.push(
      `  SKUs Woo: ${r.totals.wooSkus} · en sync: ${r.totals.inSync} · con diferencia: ${r.totals.mismatch} · sin control stock Woo: ${r.totals.unmanagedInWoo} · solo en Odoo: ${r.totals.notInWoo} · solo en Woo: ${r.totals.notInOdoo}`,
    );
  }

  if (r.negativeInOdoo.length) {
    lines.push(`\nTop SKUs con free_qty negativo en Odoo (${r.negativeInOdoo.length}):`);
    for (const n of r.negativeInOdoo.slice(0, 10)) {
      lines.push(
        `  ${n.sku.padEnd(24)} free_qty=${n.freeQty}  qty_available=${n.qtyAvailable}  ${n.name}`,
      );
    }
  }

  const interesting =
    r.mode === 'compare'
      ? r.rows.filter((x) => x.status !== 'in_sync').slice(0, maxRows)
      : r.rows.filter((x) => (x.odooFreeQty ?? 0) > 0).slice(0, maxRows);

  if (interesting.length) {
    lines.push(
      `\n${r.mode === 'compare' ? 'Principales diferencias / incidencias' : 'Top SKUs con stock disponible en Odoo'} (mostrando ${interesting.length}):`,
    );
    for (const row of interesting) {
      if (r.mode === 'compare') {
        lines.push(
          `  [${row.status.padEnd(16)}] ${row.sku.padEnd(24)} odoo=${String(row.odooPublishQty ?? '-').padStart(4)}  woo=${String(row.wooStockQty ?? '-').padStart(4)}  delta=${String(row.delta ?? '-').padStart(5)}  ${row.name}`,
        );
      } else {
        lines.push(
          `  ${row.sku.padEnd(24)} free_qty=${String(row.odooFreeQty ?? 0).padStart(5)}  publicable=${String(row.odooPublishQty ?? 0).padStart(4)}  ${row.name}`,
        );
      }
    }
  }

  return lines.join('\n');
}

export function formatStockAuditMarkdown(r: StockAuditReport, maxRows = 30): string {
  const lines: string[] = [];
  lines.push('# Auditoría de Stock Odoo ↔ WooCommerce (ADR-0020 · Dry-Run)');
  lines.push('');
  lines.push(`- **Modo:** \`${r.mode}\` (100 % solo lectura, sin escrituras)`);
  lines.push(
    `- **Filtro \`ODOO_STOCK_LOCATION_ID\`:** \`${r.locationId ?? 'todas las internas'}\``,
  );
  lines.push('');
  lines.push('## 1. Ubicaciones internas en Odoo');
  lines.push('');
  lines.push('| ID | Ubicación | Almacén | Quants | SKUs > 0 | SKUs < 0 | Unidades totales |');
  lines.push('| ---: | --- | --- | ---: | ---: | ---: | ---: |');
  for (const loc of r.locations) {
    lines.push(
      `| \`${loc.id}\` | \`${loc.completeName}\` | ${loc.warehouseName} | ${loc.quantCount} | ${loc.positiveSkus} | ${loc.negativeSkus} | ${loc.totalUnits} |`,
    );
  }

  lines.push('');
  lines.push('## 2. Resumen de inventario');
  lines.push('');
  lines.push('| Métrica | Valor |');
  lines.push('| --- | ---: |');
  lines.push(`| SKUs activos con referencia interna en Odoo | ${r.totals.odooSkus} |`);
  lines.push(
    `| SKUs con \`free_qty > 0\` | ${r.totals.odooPositiveSkus} (${r.totals.odooTotalFreeUnits} uds) |`,
  );
  lines.push(`| SKUs con \`free_qty = 0\` | ${r.totals.odooZeroSkus} |`);
  lines.push(
    `| SKUs con \`free_qty < 0\` (pendientes regularización) | ${r.totals.odooNegativeSkus} |`,
  );
  if (r.mode === 'compare') {
    lines.push(`| SKUs analizados en WooCommerce | ${r.totals.wooSkus} |`);
    lines.push(`| En sincronía (\`delta = 0\`) | ${r.totals.inSync} |`);
    lines.push(`| Con diferencia (\`mismatch\`) | ${r.totals.mismatch} |`);
    lines.push(
      `| Sin gestión de stock en Woo (\`manage_stock=false\`) | ${r.totals.unmanagedInWoo} |`,
    );
    lines.push(`| Solo en Odoo (\`not_in_woo\`) | ${r.totals.notInWoo} |`);
    lines.push(`| Solo en WooCommerce (\`not_in_odoo\`) | ${r.totals.notInOdoo} |`);
  }

  if (r.negativeInOdoo.length) {
    lines.push('');
    lines.push(`## 3. SKUs con \`free_qty\` negativo en Odoo (${r.negativeInOdoo.length})`);
    lines.push('');
    lines.push('| SKU | `free_qty` | `qty_available` | Producto |');
    lines.push('| --- | ---: | ---: | --- |');
    for (const n of r.negativeInOdoo.slice(0, maxRows)) {
      lines.push(`| \`${n.sku}\` | ${n.freeQty} | ${n.qtyAvailable} | ${n.name} |`);
    }
  }

  const shown =
    r.mode === 'compare'
      ? r.rows.filter((x) => x.status !== 'in_sync').slice(0, maxRows)
      : r.rows.filter((x) => (x.odooFreeQty ?? 0) > 0).slice(0, maxRows);

  if (shown.length) {
    lines.push('');
    lines.push(
      r.mode === 'compare'
        ? `## 4. Principales diferencias Odoo vs WooCommerce (top ${shown.length})`
        : `## 4. Top SKUs con stock disponible en Odoo (top ${shown.length})`,
    );
    lines.push('');
    if (r.mode === 'compare') {
      lines.push('| Estado | SKU | Odoo (`free_qty` pub.) | WooCommerce | Delta | Producto |');
      lines.push('| --- | --- | ---: | ---: | ---: | --- |');
      for (const row of shown) {
        lines.push(
          `| \`${row.status}\` | \`${row.sku}\` | ${row.odooPublishQty ?? '—'} | ${row.wooStockQty ?? '—'} | ${row.delta ?? '—'} | ${row.name} |`,
        );
      }
    } else {
      lines.push('| SKU | `free_qty` | Publicable a Woo | Producto |');
      lines.push('| --- | ---: | ---: | --- |');
      for (const row of shown) {
        lines.push(
          `| \`${row.sku}\` | ${row.odooFreeQty ?? 0} | ${row.odooPublishQty ?? 0} | ${row.name} |`,
        );
      }
    }
  }

  return lines.join('\n');
}

function csvCell(v: string | number | boolean | null): string {
  const s = v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatStockAuditCsv(r: StockAuditReport): string {
  const lines = [
    'sku,estado,odoo_free_qty,odoo_publicable,woo_stock_qty,woo_manage_stock,delta,producto',
  ];
  for (const row of r.rows) {
    lines.push(
      [
        row.sku,
        row.status,
        row.odooFreeQty,
        row.odooPublishQty,
        row.wooStockQty,
        row.wooManageStock,
        row.delta,
        row.name,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}
