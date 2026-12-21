import { describe, expect, it, vi } from 'vitest';
import { PermanentError, RetryableError } from '../src/core/errors.js';
import { JOB_WOO_ORDER, JobProcessor } from '../src/core/processor.js';
import { backoffSeconds } from '../src/core/queue.js';
import type { TargetAdapter } from '../src/core/target.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter } from '../src/targets/odoo/adapter.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap, MemoryQueue, MemorySyncLog, silentLog } from './helpers.js';

function setup(target: TargetAdapter, maxAttempts = 3) {
  const queue = new MemoryQueue();
  const syncLog = new MemorySyncLog();
  const notifier = { alert: vi.fn(async () => {}) };
  const woo = { setOrderMeta: vi.fn(async () => {}) };
  const processor = new JobProcessor({
    queue,
    target,
    syncLog,
    woo,
    notifier,
    log: silentLog,
    parseOrder: (p) => wooOrderToOrder(p, { vatMetaKeys: [] }),
    options: {
      syncStatuses: ['processing', 'completed', 'cancelled'],
      maxAttempts,
      batchSize: 20,
      timeBudgetMs: 5_000,
    },
  });
  return { queue, syncLog, notifier, woo, processor };
}

const enqueueFixture = (queue: MemoryQueue, status = 'processing') =>
  queue.enqueue({
    type: JOB_WOO_ORDER,
    dedupeKey: `woo:order:${fixture.id}:${status}`,
    entityKey: `order:${fixture.id}`,
    payload: { ...fixture, status },
  });

describe('JobProcessor', () => {
  it('envía el pedido al destino y guarda el id en WooCommerce', async () => {
    const target: TargetAdapter = {
      name: 'odoo',
      ping: async () => {},
      upsertOrder: vi.fn(async () => ({ targetId: '77', alreadyExisted: false, warnings: [] })),
    };
    const { queue, woo, processor } = setup(target);
    await enqueueFixture(queue);

    const summary = await processor.run();

    expect(summary).toMatchObject({ claimed: 1, done: 1, dead: 0 });
    expect(target.upsertOrder).toHaveBeenCalledOnce();
    expect(woo.setOrderMeta).toHaveBeenCalledWith('4521', '_odoo_id', '77');
    expect(queue.byId(1).status).toBe('done');
  });

  it('reintenta errores temporales y luego tiene éxito', async () => {
    const upsert = vi
      .fn()
      .mockRejectedValueOnce(new RetryableError('Odoo no responde'))
      .mockResolvedValueOnce({ targetId: '77', alreadyExisted: false, warnings: [] });
    const { queue, processor } = setup({ name: 'odoo', ping: async () => {}, upsertOrder: upsert });
    await enqueueFixture(queue);

    expect(await processor.run()).toMatchObject({ retried: 1 });
    expect(queue.byId(1).status).toBe('failed');
    expect(await processor.run()).toMatchObject({ claimed: 0 }); // todavía en espera

    queue.fastForward();
    expect(await processor.run()).toMatchObject({ done: 1 });
  });

  it('marca dead y alerta ante errores de datos, sin reintentar', async () => {
    const { queue, notifier, processor } = setup({
      name: 'odoo',
      ping: async () => {},
      upsertOrder: async () => {
        throw new PermanentError('SKU no encontrado en Odoo: X');
      },
    });
    await enqueueFixture(queue);

    expect(await processor.run()).toMatchObject({ dead: 1 });
    expect(queue.byId(1).status).toBe('dead');
    expect(notifier.alert).toHaveBeenCalledOnce();
  });

  it('marca dead tras agotar los intentos', async () => {
    const { queue, processor } = setup(
      {
        name: 'odoo',
        ping: async () => {},
        upsertOrder: async () => {
          throw new RetryableError('timeout');
        },
      },
      2,
    );
    await enqueueFixture(queue);
    await processor.run();
    queue.fastForward();
    await processor.run();
    expect(queue.byId(1).status).toBe('dead');
  });

  it('no vuelve a escribir en WooCommerce si el pedido ya existía', async () => {
    const { queue, woo, processor } = setup({
      name: 'odoo',
      ping: async () => {},
      upsertOrder: async () => ({ targetId: '77', alreadyExisted: true, warnings: [] }),
    });
    await enqueueFixture(queue);
    await processor.run();
    expect(woo.setOrderMeta).not.toHaveBeenCalled();
  });
});

describe('JobProcessor con el adaptador Odoo real y un Odoo falso', () => {
  function withOdoo() {
    const odoo = new FakeOdoo();
    const target = new OdooAdapter(odoo, new MemoryIdMap(), {
      confirmOrders: true,
      shippingProductSku: 'ENVIO',
      feeProductSku: 'CARGO',
      orderRefPrefix: 'WEB-',
    });
    return { odoo, ...setup(target) };
  }

  it('P1: processing y después cancelled → un solo pedido, cancelado al final', async () => {
    const { odoo, queue, processor } = withOdoo();
    await enqueueFixture(queue, 'processing');
    await processor.run();
    expect(odoo.orders.get(501)?.state).toBe('sale');

    await enqueueFixture(queue, 'cancelled');
    expect(await processor.run()).toMatchObject({ done: 1 });
    expect(odoo.orders.size).toBe(1);
    expect(odoo.orders.get(501)?.state).toBe('cancel');
  });

  it('P2: un reintento viejo de "processing" no reabre un pedido ya cancelado', async () => {
    const { odoo, queue, syncLog, processor } = withOdoo();
    odoo.failNext('product.product.search_read', new RetryableError('Odoo 502'));
    await enqueueFixture(queue, 'processing'); // job 1: falla
    await enqueueFixture(queue, 'cancelled'); // job 2: crea y cancela

    expect(await processor.run()).toMatchObject({ retried: 1, done: 1 });
    expect(odoo.orders.get(501)?.state).toBe('cancel');

    queue.fastForward();
    expect(await processor.run()).toMatchObject({ done: 1 });
    expect(odoo.orders.size).toBe(1);
    expect(odoo.orders.get(501)?.state).toBe('cancel');
    expect(
      syncLog.entries.some((e) => e.level === 'warn' && /cancelado en Odoo/.test(e.message)),
    ).toBe(true);
  });

  it('P1 bis: registra el cambio de estado de un pedido que ya existía', async () => {
    const { queue, syncLog, processor } = withOdoo();
    await enqueueFixture(queue, 'processing');
    await processor.run();
    await enqueueFixture(queue, 'cancelled');
    await processor.run();
    expect(syncLog.entries.at(-1)?.message).toMatch(/Actualizado en odoo .*cancelled/);
  });
});

describe('JobProcessor: casos de borde', () => {
  const ok: TargetAdapter = {
    name: 'odoo',
    ping: async () => {},
    upsertOrder: async () => ({ targetId: '77', alreadyExisted: false, warnings: ['aviso X'] }),
  };

  it('P3: estado fuera de SYNC_ORDER_STATUSES → done sin llamar al destino', async () => {
    const upsertOrder = vi.fn();
    const { queue, syncLog, processor } = setup({ ...ok, upsertOrder });
    await enqueueFixture(queue, 'on-hold');
    expect(await processor.run()).toMatchObject({ done: 1 });
    expect(upsertOrder).not.toHaveBeenCalled();
    expect(syncLog.entries[0]).toMatchObject({
      level: 'info',
      message: expect.stringMatching(/Ignorado/),
    });
  });

  it('P3 bis: estado configurado pero sin equivalente común → dead, nunca un estado por defecto', async () => {
    const upsertOrder = vi.fn();
    const queue = new MemoryQueue();
    const processor = new JobProcessor({
      queue,
      target: { ...ok, upsertOrder },
      syncLog: new MemorySyncLog(),
      woo: { setOrderMeta: vi.fn(async () => {}) },
      notifier: { alert: vi.fn(async () => {}) },
      log: silentLog,
      parseOrder: (p) => wooOrderToOrder(p, { vatMetaKeys: [] }),
      options: { syncStatuses: ['failed'], maxAttempts: 3, batchSize: 20, timeBudgetMs: 5_000 },
    });
    await enqueueFixture(queue, 'failed');
    expect(await processor.run()).toMatchObject({ dead: 1 });
    expect(queue.byId(1).lastError).toMatch(/sin equivalente/);
    expect(upsertOrder).not.toHaveBeenCalled();
  });

  it('P4: si falla guardar el id en WooCommerce, el job termina y queda un aviso', async () => {
    const { queue, woo, syncLog, processor } = setup(ok);
    woo.setOrderMeta.mockRejectedValueOnce(new Error('WooCommerce 500'));
    await enqueueFixture(queue);
    expect(await processor.run()).toMatchObject({ done: 1 });
    expect(syncLog.entries.some((e) => /No se pudo guardar el ID/.test(e.message))).toBe(true);
  });

  it('P5: los avisos del destino quedan en sync_log como warn', async () => {
    const { queue, syncLog, notifier, processor } = setup(ok);
    await enqueueFixture(queue);
    await processor.run();
    expect(syncLog.entries).toContainEqual(
      expect.objectContaining({ level: 'warn', message: 'aviso X' }),
    );
    expect(notifier.alert).not.toHaveBeenCalled();
  });

  it('ADR-0021: un aviso de "Total distinto" dispara alerta en el notificador además de warn', async () => {
    const { queue, syncLog, notifier, processor } = setup({
      ...ok,
      upsertOrder: async () => ({
        targetId: '77',
        alreadyExisted: false,
        warnings: [
          'Total distinto: Odoo 121 vs WooCommerce 100 (dif. 21.00). Revisar impuestos/redondeo.',
        ],
      }),
    });
    await enqueueFixture(queue);
    expect(await processor.run()).toMatchObject({ done: 1 });
    expect(syncLog.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: expect.stringMatching(/^Total distinto:/),
      }),
    );
    expect(notifier.alert).toHaveBeenCalledWith(
      'Total distinto (order:4521)',
      expect.stringMatching(/Odoo 121 vs WooCommerce 100/),
    );
  });

  it('P6: tipo de job desconocido → dead', async () => {
    const { queue, processor } = setup(ok);
    await queue.enqueue({ type: 'otro', dedupeKey: 'x', entityKey: 'x', payload: {} });
    expect(await processor.run()).toMatchObject({ dead: 1 });
  });

  it('P6 bis: si ya hay una ejecución en curso, la segunda no hace nada', async () => {
    let release: () => void = () => {};
    const slow: TargetAdapter = {
      ...ok,
      upsertOrder: () =>
        new Promise((r) => {
          release = () => r({ targetId: '1', alreadyExisted: true, warnings: [] });
        }),
    };
    const { queue, processor } = setup(slow);
    await enqueueFixture(queue);
    const first = processor.run();
    await new Promise((r) => setImmediate(r));
    expect(await processor.run()).toMatchObject({ skippedBusy: true });
    release();
    expect(await first).toMatchObject({ done: 1 });
  });
});

describe('backoff', () => {
  it('crece: 5 min, 15 min, 1 h…', () => {
    expect(backoffSeconds(1)).toBe(300);
    expect(backoffSeconds(2)).toBe(900);
    expect(backoffSeconds(3)).toBe(3600);
    expect(backoffSeconds(99)).toBe(6 * 3600);
  });
});
