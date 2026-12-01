import { readFileSync } from 'node:fs';
import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOB_WOO_ORDER, JobProcessor } from '../../src/core/processor.js';
import { MysqlJobQueue } from '../../src/core/queue.js';
import { MysqlIdMap, MysqlSyncLog } from '../../src/core/store.js';
import type { Db } from '../../src/db/pool.js';
import { wooOrderToOrder } from '../../src/sources/woo/mapper.js';
import { OdooAdapter } from '../../src/targets/odoo/adapter.js';
import { FakeOdoo } from '../fakes/odoo.js';
import fixture from '../fixtures/woo-order.json' with { type: 'json' };
import { resetTestDb, testPool, truncateAll } from './db.js';

let db: Db;

beforeAll(async () => {
  await resetTestDb();
  db = testPool();
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await truncateAll(db);
});

/** Una "instancia" de la app: comparte la BD, pero no la memoria (como tras un reinicio). */
function app(odoo: FakeOdoo) {
  const queue = new MysqlJobQueue(db);
  const woo = { setOrderMeta: vi.fn(async () => {}) };
  const processor = new JobProcessor({
    queue,
    target: new OdooAdapter(odoo, new MysqlIdMap(db), {
      confirmOrders: true,
      shippingProductSku: 'ENVIO',
      feeProductSku: 'CARGO',
      orderRefPrefix: 'WEB-',
    }),
    syncLog: new MysqlSyncLog(db),
    woo,
    notifier: { alert: vi.fn(async () => {}) },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    parseOrder: (p) => wooOrderToOrder(p, { vatMetaKeys: [] }),
    options: {
      syncStatuses: ['processing', 'completed', 'cancelled'],
      maxAttempts: 5,
      batchSize: 20,
      timeBudgetMs: 10_000,
    },
  });
  const enqueue = (payload: { id: number; status: string }) =>
    queue.enqueue({
      type: JOB_WOO_ORDER,
      dedupeKey: `woo:order:${payload.id}:${payload.status}`,
      entityKey: `order:${payload.id}`,
      payload,
    });
  return { queue, woo, processor, enqueue };
}

async function logFor(entity: string) {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT level, message FROM sync_log WHERE entity_key = ? ORDER BY id',
    [entity],
  );
  return rows as { level: string; message: string }[];
}

describe('procesador sobre MariaDB real', () => {
  it('processing → cancelled, con un reinicio entre medias: un solo pedido, cancelado', async () => {
    const odoo = new FakeOdoo();
    const first = app(odoo);
    await first.enqueue({ ...fixture, status: 'processing' });
    expect(await first.processor.run()).toMatchObject({ done: 1 });
    expect(odoo.orders.get(501)?.state).toBe('sale');
    expect(first.woo.setOrderMeta).toHaveBeenCalledWith('4521', '_odoo_id', '501');

    // "Reinicio": nueva instancia, misma BD. El id_map en MariaDB evita el duplicado.
    const second = app(odoo);
    await second.enqueue({ ...fixture, status: 'processing' }); // webhook repetido
    await second.enqueue({ ...fixture, status: 'cancelled' });
    expect(await second.processor.run()).toMatchObject({ claimed: 1, done: 1 });

    expect(odoo.orders.size).toBe(1);
    expect(odoo.orders.get(501)?.state).toBe('cancel');
    expect((await logFor('order:4521')).map((r) => r.message)).toEqual([
      'Creado en odoo (id 501, estado → confirmed)',
      'Actualizado en odoo (id 501, estado → cancelled)',
    ]);
  });

  it('un pedido real sin SKU queda en dead con el motivo en sync_log (H11)', async () => {
    const real = JSON.parse(
      readFileSync(new URL('../fixtures/woo/viabill-cancelado.json', import.meta.url), 'utf8'),
    );
    const odoo = new FakeOdoo();
    const { enqueue, processor, queue } = app(odoo);
    await enqueue(real);

    expect(await processor.run()).toMatchObject({ dead: 1 });
    expect(odoo.calls).toEqual([]); // no se tocó Odoo
    const [problem] = await queue.recent(['dead'], 5);
    expect(problem?.lastError).toMatch(/sin SKU/);
    expect(await logFor(`order:${real.id}`)).toMatchObject([{ level: 'error' }]);
  });
});
