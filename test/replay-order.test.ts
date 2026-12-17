/** ADR-0027: replay-order con --dry-run (DryRunTransport + DryRunIdMap + DryRunTarget). */
import { describe, expect, it, vi } from 'vitest';
import { formatReplayReport, parseReplayArgs, replayOrders } from '../scripts/lib/replay.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

const WRITES = /\.(create|write|unlink|action_\w+|message_post)$/;

const baseOpts = {
  mapperOptions: { vatMetaKeys: ['_billing_nif'] },
  adapterOptions: {
    confirmOrders: true,
    shippingProductSku: 'ENVIO',
    feeProductSku: 'CARGO',
    orderRefPrefix: 'WEB-',
    paymentMethods: { stripe: 'Stripe' },
  },
  syncStatuses: ['processing', 'completed', 'cancelled'],
};

describe('parseReplayArgs', () => {
  const now = new Date('2026-12-16T12:00:00Z');

  it('por defecto corre en dry-run y acepta IDs o rango --from/--to', () => {
    expect(parseReplayArgs(['57326', '57327'], now)).toEqual({
      dryRun: true,
      source: { kind: 'ids', orderIds: ['57326', '57327'] },
    });
    expect(parseReplayArgs(['--dry-run', '57326'], now)).toEqual({
      dryRun: true,
      source: { kind: 'ids', orderIds: ['57326'] },
    });
    expect(parseReplayArgs(['--apply', '57326'], now)).toEqual({
      dryRun: false,
      source: { kind: 'ids', orderIds: ['57326'] },
    });
    expect(
      parseReplayArgs(['--dry-run', '--from', '2026-11-01', '--to', '2026-12-01'], now),
    ).toEqual({
      dryRun: true,
      source: { kind: 'range', after: '2026-11-01', before: '2026-12-01' },
    });
    expect(parseReplayArgs(['--from', '2026-11-01'], now)).toEqual({
      dryRun: true,
      source: { kind: 'range', after: '2026-11-01', before: '2026-12-17' },
    });
  });

  it('rechaza combinaciones inválidas de argumentos', () => {
    expect(() => parseReplayArgs([], now)).toThrow(/al menos un ID/);
    expect(() => parseReplayArgs(['--dry-run', '--apply', '57326'], now)).toThrow(/a la vez/);
    expect(() => parseReplayArgs(['57326', '--from', '2026-11-01'], now)).toThrow(/no ambos/);
    expect(() => parseReplayArgs(['--to', '2026-12-01'], now)).toThrow(/--from/);
    expect(() => parseReplayArgs(['abc'], now)).toThrow(/ID de pedido inválido/);
    expect(() => parseReplayArgs(['--from', '2026-12-10', '--to', '2026-12-01'], now)).toThrow(
      /anterior/,
    );
    expect(() => parseReplayArgs(['--unknown', '123'], now)).toThrow(/desconocida/);
  });
});

describe('replayOrders', () => {
  it('en --dry-run no escribe en Odoo, id_map ni WooCommerce y oculta datos personales', async () => {
    const odoo = new FakeOdoo();
    odoo.paymentMethodLines.push({ id: 11, name: 'Stripe', payment_type: 'inbound' });
    const idMap = new MemoryIdMap();
    const wooWriter = { setOrderMeta: vi.fn(async () => {}) };

    const summary = await replayOrders({
      rawOrders: [fixture],
      odoo,
      wooWriter,
      ...baseOpts,
      dryRun: true,
      idMap,
    });

    expect(summary).toMatchObject({ total: 1, processed: 1, skipped: 0, errors: 0, dryRun: true });
    expect(odoo.methods().filter((m) => WRITES.test(m))).toEqual([]);
    expect(odoo.orders.size).toBe(0);
    expect(idMap.data.size).toBe(0);
    expect(wooWriter.setOrderMeta).not.toHaveBeenCalled();

    const report = formatReplayReport(summary);
    expect(report).toContain('DRY-RUN');
    expect(report).toContain('sale.order.create');
    expect(report).toContain('Base imponible');
    expect(report).toContain('_odoo_id=');
    expect(report).toContain('«oculto»');
    expect(report).not.toContain(fixture.billing.email);
    expect(report).not.toContain(fixture.billing.address_1);
    expect(report).not.toContain(fixture.billing.phone);
  });

  it('con --apply crea y confirma el pedido en Odoo y guarda _odoo_id en WooCommerce', async () => {
    const odoo = new FakeOdoo();
    odoo.paymentMethodLines.push({ id: 11, name: 'Stripe', payment_type: 'inbound' });
    const idMap = new MemoryIdMap();
    const wooWriter = { setOrderMeta: vi.fn(async () => {}) };

    const summary = await replayOrders({
      rawOrders: [fixture],
      odoo,
      wooWriter,
      ...baseOpts,
      dryRun: false,
      idMap,
    });

    expect(summary).toMatchObject({ total: 1, processed: 1, skipped: 0, errors: 0, dryRun: false });
    expect(odoo.orders.get(501)).toMatchObject({
      state: 'sale',
      preferred_payment_method_line_id: 11,
    });
    expect(await idMap.get('order', 'woocommerce', '4521', 'odoo')).toEqual({ targetId: '501' });
    expect(wooWriter.setOrderMeta).toHaveBeenCalledWith('4521', '_odoo_id', '501');
  });

  it('omite estados fuera de SYNC_ORDER_STATUSES y continúa si un pedido falla por SKU', async () => {
    const odoo = new FakeOdoo();
    const pendingOrder = { ...fixture, id: 4520, number: '4520', status: 'pending' };
    const missingSkuOrder = {
      ...fixture,
      id: 4522,
      number: '4522',
      line_items: [{ ...fixture.line_items[0], sku: 'NO-EXISTE' }],
    };

    const summary = await replayOrders({
      rawOrders: [pendingOrder, missingSkuOrder, fixture],
      odoo,
      ...baseOpts,
      dryRun: true,
    });

    expect(summary).toMatchObject({ total: 3, processed: 1, skipped: 1, errors: 1 });
    expect(summary.items[0]).toMatchObject({ kind: 'skipped', orderId: '4520' });
    expect(summary.items[1]).toMatchObject({
      kind: 'error',
      orderId: '4522',
      message: expect.stringContaining('NO-EXISTE'),
    });
    expect(summary.items[2]).toMatchObject({ kind: 'processed', orderId: '4521' });
  });
});
