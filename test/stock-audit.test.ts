import { describe, expect, it } from 'vitest';
import { parseStockAuditArgs } from '../scripts/stock-audit.js';
import {
  buildStockAuditReport,
  formatStockAuditCsv,
  formatStockAuditMarkdown,
  formatStockAuditText,
  type OdooLocationSummary,
  type OdooStockRow,
  toPublishableQty,
  type WooStockRow,
} from '../src/reports/stock-audit.js';

const sampleLocations: OdooLocationSummary[] = [
  {
    id: 6,
    completeName: 'WH/Stock',
    warehouseName: 'Eco Brain Mobility1',
    quantCount: 120,
    positiveSkus: 45,
    negativeSkus: 2,
    totalUnits: 190,
  },
  {
    id: 14,
    completeName: 'WH/Stock/Taller y Reparaciones',
    warehouseName: 'Eco Brain Mobility1',
    quantCount: 8,
    positiveSkus: 4,
    negativeSkus: 0,
    totalUnits: 6,
  },
];

const odooRows: OdooStockRow[] = [
  { sku: 'ECO-SYNC', name: 'Patinete En Sync', freeQty: 5.7, qtyAvailable: 6 },
  { sku: 'ECO-DIFF', name: 'Patinete Con Diferencia', freeQty: 8, qtyAvailable: 10 },
  { sku: 'ECO-NEG', name: 'Recambio Negativo', freeQty: -2, qtyAvailable: -2 },
  { sku: 'ECO-UNMANAGED', name: 'Accesorio Sin Control Woo', freeQty: 4, qtyAvailable: 4 },
  { sku: 'ECO-ONLY-ODOO', name: 'Solo Odoo', freeQty: 3, qtyAvailable: 3 },
];

const wooRows: WooStockRow[] = [
  { sku: 'ECO-SYNC', id: 101, manageStock: true, stockQuantity: 5 },
  { sku: 'ECO-DIFF', id: 102, manageStock: true, stockQuantity: 2 },
  { sku: 'ECO-NEG', id: 103, manageStock: true, stockQuantity: 1 },
  { sku: 'ECO-UNMANAGED', id: 104, manageStock: false, stockQuantity: null },
  { sku: 'ECO-ONLY-WOO', id: 105, manageStock: true, stockQuantity: 9 },
];

describe('ADR-0020: auditoría dry-run de stock Odoo ↔ WooCommerce', () => {
  it('aplica la misma regla de redondeo/clamping que fetchStockChanges', () => {
    expect(toPublishableQty(5.9)).toBe(5);
    expect(toPublishableQty(0)).toBe(0);
    expect(toPublishableQty(-3.2)).toBe(0);
  });

  it('clasifica diferencias, negativos, sin gestión en Woo y SKUs huérfanos en modo compare', () => {
    const r = buildStockAuditReport({
      odooRows,
      wooRows,
      locations: sampleLocations,
      locationId: 6,
    });

    expect(r.mode).toBe('compare');
    expect(r.totals).toEqual({
      odooSkus: 5,
      odooPositiveSkus: 4,
      odooZeroSkus: 0,
      odooNegativeSkus: 1,
      odooTotalFreeUnits: 20.7,
      wooSkus: 5,
      inSync: 1,
      mismatch: 2,
      unmanagedInWoo: 1,
      notInWoo: 1,
      notInOdoo: 1,
    });

    expect(r.negativeInOdoo.map((x) => x.sku)).toEqual(['ECO-NEG']);
    expect(r.rows[0]).toMatchObject({ sku: 'ECO-DIFF', status: 'mismatch', delta: 6 });
    expect(r.rows[1]).toMatchObject({
      sku: 'ECO-NEG',
      status: 'mismatch',
      odooPublishQty: 0,
      wooStockQty: 1,
      delta: -1,
    });

    const text = formatStockAuditText(r);
    const md = formatStockAuditMarkdown(r);
    const csv = formatStockAuditCsv(r);
    expect(text).toContain('WH/Stock/Taller y Reparaciones');
    expect(md).toContain('| `mismatch` | `ECO-DIFF` |');
    expect(csv).toContain('ECO-DIFF,mismatch,8,8,2,true,6,Patinete Con Diferencia');
  });

  it('funciona en modo --odoo-only para auditar inventario y ubicaciones antes de activar stock sync', () => {
    const r = buildStockAuditReport({ odooRows, locations: sampleLocations });
    expect(r.mode).toBe('odoo_only');
    expect(r.totals.wooSkus).toBe(0);
    expect(r.rows.every((x) => x.status === 'odoo_only')).toBe(true);
    expect(formatStockAuditMarkdown(r)).toContain('Top SKUs con stock disponible en Odoo');
  });

  it('parsea argumentos CLI de stock-audit correctamente', () => {
    expect(parseStockAuditArgs(['--odoo-only', '--location-id', '6', '--format', 'md'])).toEqual({
      locationId: 6,
      odooOnly: true,
      wooInput: undefined,
      format: 'md',
      out: undefined,
    });
    expect(() => parseStockAuditArgs(['--location-id', 'abc'])).toThrow(/--location-id/);
    expect(() => parseStockAuditArgs(['--format', 'pdf'])).toThrow(/Formato inválido/);
  });
});
