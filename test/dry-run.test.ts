/** ADR-0027: modo pruebas. Se lee de verdad; no se escribe nada en Odoo, id_map ni WooCommerce. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../src/core/model.js';
import { JOB_WOO_ORDER, JobProcessor } from '../src/core/processor.js';
import type { StateStore } from '../src/core/store.js';
import { DryRunWooClient, ReadOnlyStateStore } from '../src/sources/woo/dry-run.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter } from '../src/targets/odoo/adapter.js';
import { DryRunIdMap, DryRunTarget, DryRunTransport } from '../src/targets/odoo/dry-run.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap, MemoryQueue, MemorySyncLog, silentLog } from './helpers.js';

const order = wooOrderToOrder(fixture, { vatMetaKeys: ['_billing_nif'] });
const cancelled: Order = { ...order, status: 'cancelled', state: 'cancelled' };
const WRITES = /\.(create|write|unlink|action_\w+|message_post)$/;

function setup() {
  const odoo = new FakeOdoo();
  const realIdMap = new MemoryIdMap();
  const transport = new DryRunTransport(odoo);
  const idMap = new DryRunIdMap(realIdMap);
  const adapter = new OdooAdapter(transport, idMap, {
    confirmOrders: true,
    shippingProductSku: 'ENVIO',
    feeProductSku: 'CARGO',
    orderRefPrefix: 'WEB-',
  });
  const target = new DryRunTarget(adapter, transport, idMap);
  return { odoo, realIdMap, transport, target };
}

describe('DryRunTransport', () => {
  it('deja pasar las lecturas e intercepta las escrituras con IDs negativos', async () => {
    const odoo = new FakeOdoo();
    const t = new DryRunTransport(odoo);

    await t.call('product.product', 'search_read', { domain: [], fields: ['id'] });
    const ids = await t.call('res.partner', 'create', {
      vals_list: [{ name: 'A' }, { name: 'B' }],
    });
    await t.call('sale.order', 'unlink', {}, [7]);
    await t.call('sale.order', 'message_post', { body: 'x' }, [7]);

    expect(ids).toEqual([-1, -2]);
    expect(odoo.methods()).toEqual(['product.product.search_read']);
    expect(t.calls().map((c) => `${c.model}.${c.method}`)).toEqual([
      'res.partner.create',
      'sale.order.unlink',
      'sale.order.message_post',
    ]);
  });

  it('read de un registro tocado devuelve el estado simulado encima del real', async () => {
    const odoo = new FakeOdoo();
    odoo.seedOrder({ id: 42, ref: 'WEB-1', state: 'draft' });
    const t = new DryRunTransport(odoo);

    await t.call('sale.order', 'action_confirm', {}, [42]);
    const [row] = await t.call<Record<string, unknown>[]>(
      'sale.order',
      'read',
      { fields: ['state', 'amount_total'] },
      [42],
    );
    expect(row).toMatchObject({ id: 42, state: 'sale', amount_total: odoo.amountTotal });
    expect(odoo.orders.get(42)?.state).toBe('draft');
  });
});

describe('DryRunTarget + OdooAdapter', () => {
  it('pedido nuevo: recorre todo el flujo sin escribir en Odoo ni en id_map', async () => {
    const { odoo, realIdMap, target } = setup();
    const res = await target.upsertOrder(order);

    expect(odoo.methods().filter((m) => WRITES.test(m))).toEqual([]);
    expect(odoo.orders.size).toBe(0);
    expect(realIdMap.data.size).toBe(0);
    expect(res).toMatchObject({ alreadyExisted: false, stateChanged: 'confirmed' });
    expect(Number(res.targetId)).toBeLessThan(0);
    // Sin amount_total simulado no hay aviso de "Total distinto" falso
    expect(res.warnings).toEqual([]);

    const notes = res.notes ?? [];
    expect(notes.some((n) => n.includes('Odoo sale.order.create') && n.includes('WEB-4521'))).toBe(
      true,
    );
    expect(notes.some((n) => n.includes('sale.order.action_confirm'))).toBe(true);
    expect(notes.some((n) => n.startsWith('[dry-run] Base imponible'))).toBe(true);
    expect(notes.at(-1)).toMatch(/No se escribió nada en Odoo/);
  });

  it('oculta los datos personales del cliente en las notas (RGPD)', async () => {
    const { target } = setup();
    const res = await target.upsertOrder(order);
    const partner = (res.notes ?? []).find((n) => n.includes('res.partner.create')) ?? '';

    expect(partner).toContain('«oculto»');
    expect(partner).not.toContain(order.customer.email);
    expect(partner).not.toContain(order.customer.billing.line1);
  });

  it('cada pedido se simula desde cero: repetirlo no reutiliza los IDs ficticios', async () => {
    const { target } = setup();
    const first = await target.upsertOrder(order);
    const second = await target.upsertOrder(order);
    expect(second).toMatchObject({ alreadyExisted: false, targetId: first.targetId });
  });

  it('pedido existente cancelado en WooCommerce: simula la cancelación sin error', async () => {
    const { odoo, realIdMap, target } = setup();
    odoo.seedOrder({ id: 77, ref: 'WEB-4521', state: 'sale' });
    await realIdMap.set('order', 'woocommerce', '4521', 'odoo', { targetId: '77' });

    const res = await target.upsertOrder(cancelled);
    expect(res).toMatchObject({ targetId: '77', alreadyExisted: true, stateChanged: 'cancelled' });
    expect(odoo.orders.get(77)?.state).toBe('sale');
    expect(res.notes?.[0]).toContain('sale.order.action_cancel ids=[77]');
  });

  it('pedido existente sin cambios: dice que no habría escrituras', async () => {
    const { odoo, realIdMap, target } = setup();
    odoo.seedOrder({ id: 77, ref: 'WEB-4521', state: 'sale' });
    await realIdMap.set('order', 'woocommerce', '4521', 'odoo', { targetId: '77' });

    const res = await target.upsertOrder(order);
    expect(res.notes).toEqual(['[dry-run] No habría ninguna escritura en Odoo.']);
  });
});

describe('JobProcessor en dry-run', () => {
  it('el job termina en dry_run, con las notas en el historial, y se repite al reenviarlo', async () => {
    const { target } = setup();
    const queue = new MemoryQueue({ dryRun: true });
    const syncLog = new MemorySyncLog();
    const woo = { setOrderMeta: vi.fn(async () => {}) };
    const processor = new JobProcessor({
      queue,
      target,
      syncLog,
      woo,
      notifier: { alert: vi.fn(async () => {}) },
      log: silentLog,
      parseOrder: (p) => wooOrderToOrder(p, { vatMetaKeys: [] }),
      options: {
        syncStatuses: ['processing'],
        maxAttempts: 3,
        batchSize: 20,
        timeBudgetMs: 5_000,
      },
    });
    const job = {
      type: JOB_WOO_ORDER,
      dedupeKey: `woo:order:${fixture.id}:processing`,
      entityKey: `order:${fixture.id}`,
      payload: { ...fixture, status: 'processing' },
    };

    await queue.enqueue(job);
    expect(await processor.run()).toMatchObject({ done: 1, dead: 0 });
    expect(queue.byId(1).status).toBe('dry_run');
    expect(
      syncLog.entries.some((e) => e.level === 'info' && e.message.startsWith('[dry-run]')),
    ).toBe(true);

    // El mismo evento (o el mismo pedido ya en modo real) vuelve a la cola
    expect(await queue.enqueue(job)).toBe(true);
    expect(queue.byId(1).status).toBe('pending');
    expect(await queue.retry(1)).toBe(false);
  });
});

describe('WooCommerce en dry-run', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('no escribe en la tienda: lo deja en sync_log', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const syncLog = new MemorySyncLog();
    const woo = new DryRunWooClient(
      { baseUrl: 'https://tienda.test', consumerKey: 'ck', consumerSecret: 'cs' },
      syncLog,
    );

    await woo.setOrderMeta('4521', '_odoo_id', '-3');
    await woo.updateSimpleStock([{ id: 1, stock: 4 }]);
    await woo.updateVariationStock(10, [{ id: 11, stock: 0 }]);
    await woo.updateSimpleStock([]);

    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog.entries.map((e) => e.entityKey)).toEqual(['order:4521', 'stock', 'stock']);
    expect(syncLog.entries[0]?.message).toContain('_odoo_id=-3');
  });

  it('el cursor de stock se lee pero no avanza', async () => {
    const inner: StateStore = {
      get: vi.fn(async () => '2026-12-01T00:00:00.000Z'),
      set: vi.fn(async () => {}),
    };
    const state = new ReadOnlyStateStore(inner);
    expect(await state.get('stock.cursor')).toBe('2026-12-01T00:00:00.000Z');
    await state.set('stock.cursor', '2026-12-16T00:00:00.000Z');
    expect(inner.set).not.toHaveBeenCalled();
  });
});
