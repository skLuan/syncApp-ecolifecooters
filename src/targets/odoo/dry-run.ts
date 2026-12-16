import type { Order } from '../../core/model.js';
import type { Entity, IdMap, IdMapping } from '../../core/store.js';
import type { TargetAdapter, UpsertResult } from '../../core/target.js';
import type { OdooTransport } from './transport.js';

/**
 * Modo pruebas (ADR-0027). Solo existe la base de producción de Odoo: en dry-run se lee de
 * verdad, pero ninguna escritura sale de la app.
 */

/** Métodos que no cambian nada en Odoo. Cualquier otro se intercepta. */
const READ_METHODS = new Set([
  'search_read',
  'read',
  'search',
  'search_count',
  'fields_get',
  'name_search',
  'read_group',
  'formatted_read_group',
]);

/** Campos de res.partner que no se copian al registro de pruebas (RGPD). */
const PERSONAL_FIELDS = new Set(['email', 'phone', 'mobile', 'vat', 'street', 'street2']);

export interface InterceptedCall {
  model: string;
  method: string;
  params: Record<string, unknown>;
  ids?: number[];
  /** Lo que se devolvió en lugar de la respuesta de Odoo. */
  result: unknown;
}

type Values = Record<string, unknown>;

/**
 * Transporte que deja pasar las lecturas y simula las escrituras:
 *  - `create` devuelve IDs negativos (-1, -2…), que nunca existen en Odoo;
 *  - `write`, `action_confirm` y `action_cancel` cambian un estado simulado;
 *  - `read` de un registro tocado devuelve ese estado encima del real (o solo el simulado,
 *    si el ID es negativo). Así el adaptador recorre el mismo camino que en producción.
 * Los importes que calcula Odoo (`amount_total`, impuestos) no se pueden simular: se omiten.
 */
export class DryRunTransport implements OdooTransport {
  private intercepted: InterceptedCall[] = [];
  private simulated = new Map<string, Values>();
  private nextId = -1;

  constructor(private readonly inner: OdooTransport) {}

  /** Vacía lo registrado y el estado simulado. Se llama antes de cada pedido. */
  reset(): void {
    this.intercepted = [];
    this.simulated.clear();
    this.nextId = -1;
  }

  /** Llamadas interceptadas desde el último `reset`. */
  calls(): readonly InterceptedCall[] {
    return this.intercepted;
  }

  async call<T>(
    model: string,
    method: string,
    params: Record<string, unknown> = {},
    ids?: number[],
  ): Promise<T> {
    if (READ_METHODS.has(method)) return (await this.read(model, method, params, ids)) as T;

    const result = this.simulate(model, method, params, ids ?? []);
    this.intercepted.push({ model, method, params, ...(ids ? { ids } : {}), result });
    return result as T;
  }

  private key(model: string, id: number) {
    return `${model}:${id}`;
  }

  private async read(
    model: string,
    method: string,
    params: Record<string, unknown>,
    ids: number[] | undefined,
  ): Promise<unknown> {
    if (method !== 'read' || !ids) return this.inner.call(model, method, params, ids);

    const fields = (params.fields ?? []) as string[];
    const real = ids.filter((id) => id > 0);
    const rows = real.length
      ? await this.inner.call<Values[]>(model, method, params, real)
      : ([] as Values[]);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    return ids.flatMap((id) => {
      const sim = this.simulated.get(this.key(model, id));
      const base = byId.get(id);
      if (!base && !sim) return [];
      const row: Values = { id, ...base };
      if (sim) {
        for (const f of fields) if (Object.hasOwn(sim, f)) row[f] = sim[f];
      }
      return [row];
    });
  }

  private simulate(model: string, method: string, params: Values, ids: number[]): unknown {
    switch (method) {
      case 'create': {
        const list = (params.vals_list ?? []) as Values[];
        const created = list.map((vals) => {
          const id = this.nextId--;
          this.simulated.set(this.key(model, id), {
            ...vals,
            ...(model === 'sale.order' ? { state: 'draft', amount_untaxed: untaxed(vals) } : {}),
          });
          return id;
        });
        return created;
      }
      case 'write':
        for (const id of ids) this.patch(model, id, (params.vals ?? {}) as Values);
        return true;
      case 'action_confirm':
        for (const id of ids) this.patch(model, id, { state: 'sale' });
        return true;
      case 'action_cancel':
        for (const id of ids) this.patch(model, id, { state: 'cancel' });
        return true;
      default:
        return true;
    }
  }

  private patch(model: string, id: number, vals: Values) {
    const k = this.key(model, id);
    this.simulated.set(k, { ...this.simulated.get(k), ...vals });
  }
}

/** Base imponible de un sale.order a partir de sus líneas `[0, 0, vals]`. */
function untaxed(vals: Values): number {
  const lines = (vals.order_line ?? []) as [number, number, Values][];
  const sum = lines.reduce(
    (s, [, , l]) => s + Number(l.price_unit ?? 0) * Number(l.product_uom_qty ?? 0),
    0,
  );
  return Math.round(sum * 100) / 100;
}

/**
 * IdMap que lee de la tabla real y guarda en memoria. Sin esto, los IDs negativos del
 * dry-run acabarían en `id_map` y la ejecución real creería que el pedido ya existe.
 */
export class DryRunIdMap implements IdMap {
  private overlay = new Map<string, IdMapping>();

  constructor(private readonly inner: IdMap) {}

  reset(): void {
    this.overlay.clear();
  }

  private k(e: Entity, s: string, id: string, t: string) {
    return `${e}|${s}|${id}|${t}`;
  }

  async get(e: Entity, s: string, id: string, t: string) {
    return this.overlay.get(this.k(e, s, id, t)) ?? this.inner.get(e, s, id, t);
  }

  async set(e: Entity, s: string, id: string, t: string, m: IdMapping) {
    this.overlay.set(this.k(e, s, id, t), m);
  }
}

/** Una línea legible por llamada interceptada, sin datos personales. */
export function describeCall(c: InterceptedCall): string {
  const params = maskPersonal(c.model, c.params);
  const ids = c.ids ? ` ids=${JSON.stringify(c.ids)}` : '';
  const result = c.method === 'create' ? ` → id ${JSON.stringify(c.result)}` : '';
  return `[dry-run] Odoo ${c.model}.${c.method}${ids}${result}: ${JSON.stringify(params)}`;
}

function maskPersonal(model: string, params: Values): Values {
  if (model !== 'res.partner') return params;
  const mask = (vals: Values) =>
    Object.fromEntries(
      Object.entries(vals).map(([k, v]) => [k, PERSONAL_FIELDS.has(k) && v ? '«oculto»' : v]),
    );
  return {
    ...params,
    ...(Array.isArray(params.vals_list)
      ? { vals_list: (params.vals_list as Values[]).map(mask) }
      : {}),
    ...(params.vals ? { vals: mask(params.vals as Values) } : {}),
  };
}

/**
 * Destino en modo pruebas: delega en el adaptador real (que habla con `DryRunTransport` y
 * `DryRunIdMap`) y devuelve, como notas del job, lo que habría escrito en Odoo.
 */
export class DryRunTarget implements TargetAdapter {
  readonly name: string;
  readonly fetchStockChanges?: TargetAdapter['fetchStockChanges'];

  constructor(
    private readonly inner: TargetAdapter,
    private readonly transport: DryRunTransport,
    private readonly idMap: DryRunIdMap,
  ) {
    this.name = inner.name;
    // El stock solo lee de Odoo: se deja pasar.
    if (inner.fetchStockChanges) this.fetchStockChanges = inner.fetchStockChanges.bind(inner);
  }

  ping(): Promise<void> {
    return this.inner.ping();
  }

  async upsertOrder(order: Order): Promise<UpsertResult> {
    // Cada pedido se simula desde el estado real de Odoo, sin restos del anterior.
    this.transport.reset();
    this.idMap.reset();
    const result = await this.inner.upsertOrder(order);
    const calls = this.transport.calls();
    const notes = calls.map(describeCall);
    const sale = calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    if (sale) {
      notes.push(
        `[dry-run] Base imponible ${untaxed(((sale.params.vals_list ?? []) as Values[])[0] ?? {})} ` +
          `${order.currency}; IVA según WooCommerce ${order.totalTax}, total ${order.total}. ` +
          'Odoo calcularía los impuestos al crear el pedido.',
      );
    }
    notes.push(
      calls.length
        ? `[dry-run] No se escribió nada en Odoo (${calls.length} escritura(s) simulada(s)).`
        : '[dry-run] No habría ninguna escritura en Odoo.',
    );
    return { ...result, notes: [...(result.notes ?? []), ...notes] };
  }
}
