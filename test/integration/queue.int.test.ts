import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MysqlJobQueue } from '../../src/core/queue.js';
import { MysqlIdMap, MysqlStateStore, MysqlSyncLog } from '../../src/core/store.js';
import { runMigrations } from '../../src/db/migrate.js';
import type { Db } from '../../src/db/pool.js';
import { resetTestDb, silent, testConfig, testPool, truncateAll } from './db.js';

let db: Db;
let queue: MysqlJobQueue;

const job = (n: number | string, payload: unknown = { n }) => ({
  type: 'woo.order',
  dedupeKey: `woo:order:${n}:processing`,
  entityKey: `order:${n}`,
  payload,
});

async function row(id: number) {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM sync_jobs WHERE id = ?', [id]);
  return rows[0];
}

beforeAll(async () => {
  await resetTestDb();
  db = testPool();
  queue = new MysqlJobQueue(db);
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await truncateAll(db);
});

describe('migraciones', () => {
  it('I1: aplicarlas dos veces no falla ni repite nada', async () => {
    expect(await runMigrations(testConfig, silent)).toEqual([]);
    const [rows] = await db.query<RowDataPacket[]>('SELECT name FROM schema_migrations');
    expect(rows.map((r) => r.name)).toContain('001_init.sql');
    expect(rows.map((r) => r.name)).toContain('002_sync_jobs_dry_run.sql');
  });
});

describe('MysqlJobQueue en dry-run (ADR-0027)', () => {
  it('el job termina en dry_run; el mismo evento lo vuelve a poner en cola con el payload nuevo', async () => {
    const dry = new MysqlJobQueue(db, { dryRun: true });
    await dry.enqueue(job(40, { v: 1 }));
    const [claimed] = await dry.claim(1);
    await dry.complete(claimed?.id ?? 0);
    expect(await row(claimed?.id ?? 0)).toMatchObject({ status: 'dry_run' });
    expect((await queue.stats()).dry_run).toBe(1);

    // Ya en modo real: el webhook repetido no se descarta por la deduplicación
    expect(await queue.enqueue(job(40, { v: 2 }))).toBe(true);
    expect(await row(claimed?.id ?? 0)).toMatchObject({ status: 'pending', attempts: 0 });
    const [again] = await queue.claim(1);
    expect(again?.payload).toEqual({ v: 2 });
    await queue.complete(again?.id ?? 0);
    expect(await queue.enqueue(job(40))).toBe(false);
  });

  it('retry acepta un job en dry_run', async () => {
    const dry = new MysqlJobQueue(db, { dryRun: true });
    await dry.enqueue(job(41));
    const [claimed] = await dry.claim(1);
    await dry.complete(claimed?.id ?? 0);
    expect(await queue.retry(claimed?.id ?? 0)).toBe(true);
  });
});

describe('MysqlJobQueue', () => {
  it('I4: el mismo dedupeKey se encola una sola vez', async () => {
    expect(await queue.enqueue(job(1))).toBe(true);
    expect(await queue.enqueue(job(1))).toBe(false);
    const [rows] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM sync_jobs');
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('guarda el payload sin perder caracteres (utf8mb4)', async () => {
    const payload = { city: 'Cornellà de Llobregat', name: 'Ñandú 🛴', total: '1390.00' };
    await queue.enqueue(job(2, payload));
    const [claimed] = await queue.claim(1);
    expect(claimed?.payload).toEqual(payload);
  });

  it('ciclo completo: claim → running (intento 1) → done', async () => {
    await queue.enqueue(job(3));
    const [j] = await queue.claim(5);
    expect(j).toMatchObject({
      status: 'running',
      attempts: 1,
      dedupeKey: 'woo:order:3:processing',
    });
    expect(await queue.claim(5)).toEqual([]); // reservado: nadie más lo toma
    await queue.complete(j?.id ?? 0);
    expect(await row(j?.id ?? 0)).toMatchObject({ status: 'done', locked_by: null });
  });

  it('un job con reintento programado no se toma hasta que llega su hora', async () => {
    await queue.enqueue(job(4));
    const [j] = await queue.claim(1);
    await queue.fail(j?.id ?? 0, 'Odoo 502', { retryInSeconds: 300 });
    expect(await queue.claim(5)).toEqual([]);

    await db.query(
      'UPDATE sync_jobs SET run_after = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE id = ?',
      [j?.id],
    );
    const [again] = await queue.claim(5);
    expect(again).toMatchObject({ id: j?.id, attempts: 2, lastError: 'Odoo 502' });
  });

  it('dead → aparece en stats y recent; retry lo devuelve a pending con 0 intentos', async () => {
    await queue.enqueue(job(5));
    await queue.enqueue(job(6));
    const [a] = await queue.claim(1);
    await queue.fail(a?.id ?? 0, 'SKU no encontrado', { dead: true });

    expect(await queue.stats()).toMatchObject({ dead: 1, pending: 1 });
    expect(await queue.recent(['failed', 'dead'], 10)).toMatchObject([
      { id: a?.id, status: 'dead', lastError: 'SKU no encontrado' },
    ]);
    expect(await queue.retry(a?.id ?? 0)).toBe(true);
    expect(await queue.retry(a?.id ?? 0)).toBe(false); // ya no está en failed/dead
    expect(await row(a?.id ?? 0)).toMatchObject({ status: 'pending', attempts: 0 });
    expect(await queue.recent([], 10)).toEqual([]);
  });

  it('I2: cuatro reservas simultáneas no comparten ningún job', async () => {
    for (let i = 0; i < 20; i++) await queue.enqueue(job(100 + i));
    // Dos pools (como dos procesos) y dos reservas en cada uno, a la vez.
    const other = testPool();
    const q2 = new MysqlJobQueue(other);
    try {
      const batches = await Promise.all([queue.claim(5), q2.claim(5), queue.claim(5), q2.claim(5)]);
      const ids = batches.flat().map((j) => j.id);
      expect(ids).toHaveLength(20);
      expect(new Set(ids).size).toBe(20);
    } finally {
      await other.end();
    }
  });

  it('I3: una reserva caducada (proceso muerto) la retoma otro proceso', async () => {
    await queue.enqueue(job(7));
    const [j] = await queue.claim(1);
    expect(await queue.claim(1)).toEqual([]);

    await db.query(
      'UPDATE sync_jobs SET locked_until = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE id = ?',
      [j?.id],
    );
    const [taken] = await queue.claim(1);
    expect(taken).toMatchObject({ id: j?.id, attempts: 2, status: 'running' });
  });

  it('I6: con el MySQL en otra zona horaria (+02:00), un job nuevo se procesa enseguida', async () => {
    const madrid = testPool('+02:00');
    try {
      const q = new MysqlJobQueue(madrid);
      await q.enqueue(job(8));
      const [j] = await q.claim(1);
      expect(j?.dedupeKey).toBe('woo:order:8:processing');
    } finally {
      await madrid.end();
    }
  });
});

describe('zona horaria', () => {
  it('I7: el pool de la app deja cada sesión en UTC', async () => {
    const [rows] = await db.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz');
    expect(rows[0]?.tz).toBe('+00:00');
  });
});

describe('stores', () => {
  it('I5: id_map hace upsert por clave única y conserva extra', async () => {
    const idMap = new MysqlIdMap(db);
    expect(await idMap.get('order', 'woocommerce', '57330', 'odoo')).toBeNull();
    await idMap.set('order', 'woocommerce', '57330', 'odoo', { targetId: '501' });
    await idMap.set('order', 'woocommerce', '57330', 'odoo', {
      targetId: '502',
      extra: { parentId: 55466 },
    });
    expect(await idMap.get('order', 'woocommerce', '57330', 'odoo')).toEqual({
      targetId: '502',
      extra: { parentId: 55466 },
    });
    const [rows] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM id_map');
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('sync_log y sync_state', async () => {
    const log = new MysqlSyncLog(db);
    await log.write({ jobId: 1, entityKey: 'order:1', level: 'warn', message: 'Total distinto' });
    const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM sync_log');
    expect(rows[0]).toMatchObject({ job_id: 1, level: 'warn', message: 'Total distinto' });

    const state = new MysqlStateStore(db);
    expect(await state.get('stock.cursor')).toBeNull();
    await state.set('stock.cursor', '2026-11-01T00:00:00.000Z');
    await state.set('stock.cursor', '2026-12-01T00:00:00.000Z');
    expect(await state.get('stock.cursor')).toBe('2026-12-01T00:00:00.000Z');
  });
});
