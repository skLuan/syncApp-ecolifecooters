import { errorMessage } from '../../src/core/errors.js';
import type { Entity, IdMap, IdMapping } from '../../src/core/store.js';
import type { TargetAdapter, UpsertResult } from '../../src/core/target.js';
import { assertOrderSyncable } from '../../src/core/validate.js';
import { type WooMapperOptions, wooOrderToOrder } from '../../src/sources/woo/mapper.js';
import { OdooAdapter, type OdooAdapterOptions } from '../../src/targets/odoo/adapter.js';
import { DryRunIdMap, DryRunTarget, DryRunTransport } from '../../src/targets/odoo/dry-run.js';
import type { OdooTransport } from '../../src/targets/odoo/transport.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER_ID_RE = /^\d+$/;

export type ReplaySource =
  | { kind: 'ids'; orderIds: string[] }
  | { kind: 'range'; after: string; before: string };

export interface ReplayArgs {
  dryRun: boolean;
  source: ReplaySource;
}

function tomorrowUtc(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString().slice(0, 10);
}

/**
 * Parsea los argumentos de `scripts/replay-order.ts` (ADR-0027).
 * Por defecto corre en `--dry-run` (sin escribir en Odoo ni en WooCommerce);
 * exige `--apply` para escribir de verdad.
 */
export function parseReplayArgs(argv: string[], now = new Date()): ReplayArgs {
  let sawDryRun = false;
  let sawApply = false;
  let from: string | undefined;
  let to: string | undefined;
  const orderIds: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--dry-run') {
      sawDryRun = true;
    } else if (arg === '--apply') {
      sawApply = true;
    } else if (arg === '--from') {
      from = argv[++i];
      if (!from) throw new Error('Falta la fecha tras --from (formato AAAA-MM-DD).');
    } else if (arg === '--to') {
      to = argv[++i];
      if (!to) throw new Error('Falta la fecha tras --to (formato AAAA-MM-DD).');
    } else if (arg.startsWith('-')) {
      throw new Error(`Opción desconocida: ${arg}. Usa --dry-run, --apply, --from o --to.`);
    } else {
      if (!ORDER_ID_RE.test(arg)) {
        throw new Error(`ID de pedido inválido: "${arg}" (se espera un número entero).`);
      }
      orderIds.push(arg);
    }
  }

  if (sawDryRun && sawApply) {
    throw new Error('No se pueden usar --dry-run y --apply a la vez.');
  }
  if (orderIds.length > 0 && (from !== undefined || to !== undefined)) {
    throw new Error('Indica IDs de pedido o un rango (--from / --to), pero no ambos a la vez.');
  }
  if (to !== undefined && from === undefined) {
    throw new Error('--to requiere indicar también --from.');
  }

  if (from !== undefined) {
    const after = from;
    const before = to ?? tomorrowUtc(now);
    if (!DATE_RE.test(after) || !DATE_RE.test(before)) {
      throw new Error(
        `Formato de fecha inválido (esperado AAAA-MM-DD): desde=${after}, hasta=${before}`,
      );
    }
    if (after >= before) {
      throw new Error(`La fecha --from (${after}) debe ser anterior a --to (${before}).`);
    }
    return { dryRun: !sawApply, source: { kind: 'range', after, before } };
  }

  if (orderIds.length === 0) {
    throw new Error(
      'Indica al menos un ID de pedido o un rango --from AAAA-MM-DD [--to AAAA-MM-DD].',
    );
  }

  return { dryRun: !sawApply, source: { kind: 'ids', orderIds } };
}

/** IdMap en memoria para scripts que no se conectan a MySQL. */
class LocalMemoryIdMap implements IdMap {
  private readonly map = new Map<string, IdMapping>();
  private k(e: Entity, s: string, id: string, t: string) {
    return `${e}|${s}|${id}|${t}`;
  }
  async get(e: Entity, s: string, id: string, t: string) {
    return this.map.get(this.k(e, s, id, t)) ?? null;
  }
  async set(e: Entity, s: string, id: string, t: string, m: IdMapping) {
    this.map.set(this.k(e, s, id, t), m);
  }
}

export interface ReplayWooWriter {
  setOrderMeta(orderId: string, key: string, value: string): Promise<void>;
}

export type ReplayItemResult =
  | {
      kind: 'processed';
      orderId: string;
      number: string;
      status: string;
      result: UpsertResult;
    }
  | {
      kind: 'skipped';
      orderId: string;
      number: string;
      status: string;
      reason: string;
    }
  | {
      kind: 'error';
      orderId: string;
      message: string;
    };

export interface ReplaySummary {
  dryRun: boolean;
  total: number;
  processed: number;
  skipped: number;
  errors: number;
  items: ReplayItemResult[];
}

export interface RunReplayOptions {
  rawOrders: unknown[];
  odoo: OdooTransport;
  wooWriter?: ReplayWooWriter;
  mapperOptions: WooMapperOptions;
  adapterOptions: OdooAdapterOptions;
  syncStatuses: string[];
  dryRun: boolean;
  /** Permite inyectar un IdMap existente (en tests o en integración con BD). */
  idMap?: IdMap;
}

/**
 * Reejecuta pedidos de WooCommerce contra Odoo.
 * Con `dryRun: true` envuelve transporte e `id_map` en `DryRunTransport` + `DryRunIdMap` +
 * `DryRunTarget` (ADR-0027): lee de verdad, pero no escribe nada en Odoo ni en WooCommerce.
 */
export async function replayOrders(opts: RunReplayOptions): Promise<ReplaySummary> {
  const baseIdMap = opts.idMap ?? new LocalMemoryIdMap();
  let target: TargetAdapter;

  if (opts.dryRun) {
    const dryTransport = new DryRunTransport(opts.odoo);
    const dryIdMap = new DryRunIdMap(baseIdMap);
    const adapter = new OdooAdapter(dryTransport, dryIdMap, opts.adapterOptions);
    target = new DryRunTarget(adapter, dryTransport, dryIdMap);
  } else {
    target = new OdooAdapter(opts.odoo, baseIdMap, opts.adapterOptions);
  }

  const summary: ReplaySummary = {
    dryRun: opts.dryRun,
    total: opts.rawOrders.length,
    processed: 0,
    skipped: 0,
    errors: 0,
    items: [],
  };

  for (const raw of opts.rawOrders) {
    const fallbackId = String((raw as { id?: unknown } | null)?.id ?? '?');
    try {
      const order = wooOrderToOrder(raw, opts.mapperOptions);

      if (!opts.syncStatuses.includes(order.status) || order.state === null) {
        summary.skipped += 1;
        summary.items.push({
          kind: 'skipped',
          orderId: order.externalId,
          number: order.number,
          status: order.status,
          reason: `estado "${order.status}" fuera de SYNC_ORDER_STATUSES`,
        });
        continue;
      }

      assertOrderSyncable(order);
      const result = await target.upsertOrder(order);
      const notes = [...(result.notes ?? [])];
      const warnings = [...result.warnings];

      if (!result.alreadyExisted) {
        if (opts.dryRun) {
          notes.push(
            `[dry-run] WooCommerce pedido #${order.externalId}: _odoo_id=${result.targetId} (no escrito).`,
          );
        } else if (opts.wooWriter) {
          try {
            await opts.wooWriter.setOrderMeta(order.externalId, '_odoo_id', result.targetId);
          } catch (err) {
            warnings.push(`No se pudo guardar _odoo_id en WooCommerce: ${errorMessage(err)}`);
          }
        }
      }

      summary.processed += 1;
      summary.items.push({
        kind: 'processed',
        orderId: order.externalId,
        number: order.number,
        status: order.status,
        result: { ...result, warnings, notes },
      });
    } catch (err) {
      summary.errors += 1;
      summary.items.push({
        kind: 'error',
        orderId: fallbackId,
        message: errorMessage(err),
      });
    }
  }

  return summary;
}

/** Resumen legible por pedido (sin datos personales en dry-run ni en modo real). */
export function formatReplayReport(summary: ReplaySummary): string {
  const mode = summary.dryRun ? 'DRY-RUN (sin escribir en Odoo ni WooCommerce)' : 'APLICADO';
  const lines: string[] = [
    `Reejecución de pedidos (replay-order) · ${mode}`,
    `Total: ${summary.total} · procesados: ${summary.processed} · omitidos: ${summary.skipped} · errores: ${summary.errors}`,
  ];

  for (const item of summary.items) {
    lines.push('');
    if (item.kind === 'skipped') {
      lines.push(`- Pedido #${item.number} (id ${item.orderId}): omitido (${item.reason})`);
      continue;
    }
    if (item.kind === 'error') {
      lines.push(`✗ Pedido id ${item.orderId}: ${item.message}`);
      continue;
    }
    const r = item.result;
    const action = r.alreadyExisted ? 'ya existía' : 'creado';
    const state = r.stateChanged ? `, estado → ${r.stateChanged}` : '';
    lines.push(
      `✓ Pedido #${item.number} [${item.status}] → Odoo id ${r.targetId} (${action}${state})`,
    );
    for (const w of r.warnings) lines.push(`  [aviso] ${w}`);
    for (const n of r.notes ?? []) lines.push(`  ${n}`);
  }

  if (summary.dryRun) {
    lines.push('');
    lines.push(
      '[dry-run] No se escribió nada en Odoo ni en WooCommerce. Pasa --apply para aplicar.',
    );
  }

  return lines.join('\n');
}
