import { PermanentError } from '../../src/core/errors.js';
import type { OdooTransport } from '../../src/targets/odoo/transport.js';

export type Call = {
  model: string;
  method: string;
  params: Record<string, unknown>;
  ids?: number[];
};

export interface FakeSaleOrder {
  id: number;
  ref: string;
  state: 'draft' | 'sent' | 'sale' | 'cancel';
  date_order: string;
  amount_total: number;
  /** Pedido bloqueado (o con factura publicada): Odoo no deja cancelarlo. */
  locked?: boolean;
  source_id?: number;
  medium_id?: number;
  campaign_id?: number;
  preferred_payment_method_line_id?: number;
  tag_ids?: unknown[];
}

export interface FakePartner {
  id: number;
  name?: string;
  email?: string;
  parent_id?: number;
  type?: string;
  street?: string | false;
  street2?: string | false;
  zip?: string | false;
  city?: string | false;
  country_id?: number | [number, string] | false;
  phone?: string | false;
}

export interface FakePaymentMethodLine {
  id: number;
  name: string;
  payment_type: 'inbound' | 'outbound';
}

/** Fecha que pone el Odoo falso al confirmar, igual que hace Odoo con `date_order = now()`. */
export const ODOO_NOW = '2026-12-01 09:00:00';

/**
 * Odoo falso con estado: recuerda cada sale.order y se comporta como Odoo en lo que importa:
 *  - `action_confirm` sobrescribe `date_order` con la fecha actual;
 *  - `action_cancel` sobre un pedido no borrador devuelve el asistente y NO cancela,
 *    salvo que se pase `context.disable_cancel_warning`;
 *  - cancelar un pedido bloqueado lanza UserError (permanente).
 */
export class FakeOdoo implements OdooTransport {
  calls: Call[] = [];
  products = new Map([
    ['VIN-M41-CLAW-ROJO-COMP', 11],
    ['CASCO-INTEGRA-NEG', 12],
    ['ENVIO', 99],
    ['CARGO', 98],
  ]);
  partners: FakePartner[] = [];
  orders = new Map<number, FakeSaleOrder>();
  /** Registros de utm.source / utm.medium / utm.campaign, por modelo. */
  utm = new Map<string, { id: number; name: string; title?: string }[]>();
  /** Líneas de método de pago (account.payment.method.line). */
  paymentMethodLines: FakePaymentMethodLine[] = [];
  /** Etiquetas de ventas/CRM (crm.tag). */
  tags: { id: number; name: string }[] = [];
  private nextUtmId = 700;
  private nextTagId = 800;
  /** amount_total que Odoo "calcula" al crear el pedido. */
  amountTotal = 120.8;
  private nextOrderId = 501;
  private nextPartnerId = 200;
  private failures: { key: string; error: Error }[] = [];

  /** Simula un pedido que ya existe en Odoo. */
  seedOrder(o: Partial<FakeSaleOrder> & { id: number; ref: string }) {
    this.orders.set(o.id, {
      state: 'draft',
      date_order: '2026-11-27 10:15:00',
      amount_total: this.amountTotal,
      ...o,
    });
  }

  /** La próxima llamada a `model.method` lanza este error (una sola vez). */
  failNext(key: string, error: Error) {
    this.failures.push({ key, error });
  }

  methods() {
    return this.calls.map((c) => `${c.model}.${c.method}`);
  }

  async call<T>(
    model: string,
    method: string,
    params: Record<string, unknown> = {},
    ids?: number[],
  ) {
    this.calls.push({ model, method, params, ids });
    const key = `${model}.${method}`;
    const failure = this.failures.findIndex((f) => f.key === key);
    if (failure >= 0) {
      const [f] = this.failures.splice(failure, 1);
      throw f?.error;
    }
    return this.handle(key, params, ids ?? []) as T;
  }

  private order(id: number | undefined): FakeSaleOrder {
    const so = id === undefined ? undefined : this.orders.get(id);
    if (!so) throw new PermanentError(`Odoo MissingError: sale.order(${id}) no existe`);
    return so;
  }

  private handle(key: string, params: Record<string, unknown>, ids: number[]): unknown {
    const domain = (params.domain ?? []) as [string, string, unknown][];
    switch (key) {
      case 'sale.order.search_read': {
        const ref = domain.find((d) => d[0] === 'client_order_ref')?.[2];
        return [...this.orders.values()].filter((o) => o.ref === ref).map((o) => ({ id: o.id }));
      }
      case 'sale.order.create': {
        const vals = (params.vals_list as Record<string, unknown>[])[0] ?? {};
        const id = this.nextOrderId++;
        this.orders.set(id, {
          id,
          ref: String(vals.client_order_ref),
          state: 'draft',
          date_order: String(vals.date_order),
          amount_total: this.amountTotal,
          source_id: vals.source_id as number | undefined,
          medium_id: vals.medium_id as number | undefined,
          campaign_id: vals.campaign_id as number | undefined,
          preferred_payment_method_line_id: vals.preferred_payment_method_line_id as
            | number
            | undefined,
          tag_ids: vals.tag_ids as unknown[] | undefined,
        });
        return [id];
      }
      case 'sale.order.read': {
        const fields = (params.fields ?? []) as string[];
        return ids.map((id) => {
          const so = this.order(id) as unknown as Record<string, unknown>;
          return Object.fromEntries([['id', id], ...fields.map((f) => [f, so[f]])]);
        });
      }
      case 'sale.order.write': {
        for (const id of ids) Object.assign(this.order(id), params.vals);
        return true;
      }
      case 'sale.order.action_confirm': {
        for (const id of ids) {
          const so = this.order(id);
          if (so.state === 'cancel') {
            throw new PermanentError('Odoo UserError: no se puede confirmar un pedido cancelado');
          }
          so.state = 'sale';
          so.date_order = ODOO_NOW;
        }
        return true;
      }
      case 'sale.order.action_cancel': {
        const ctx = (params.context ?? {}) as Record<string, unknown>;
        const orders = ids.map((id) => this.order(id));
        if (orders.some((so) => so.locked)) {
          throw new PermanentError('Odoo UserError: no se puede cancelar un pedido bloqueado');
        }
        if (orders.some((so) => so.state !== 'draft') && !ctx.disable_cancel_warning) {
          return { type: 'ir.actions.act_window', res_model: 'sale.order.cancel' };
        }
        for (const so of orders) so.state = 'cancel';
        return true;
      }
      case 'product.product.search_read': {
        const skus = (domain[0]?.[2] ?? []) as string[];
        return skus
          .filter((s) => this.products.has(s))
          .map((s) => ({ id: this.products.get(s), default_code: s }));
      }
      case 'res.country.search_read':
        return [{ id: 68 }];
      case 'res.partner.search_read': {
        const email = domain.find((d) => d[0] === 'email')?.[2];
        const parent = domain.find((d) => d[0] === 'parent_id')?.[2];
        const fields = (params.fields ?? ['id']) as string[];
        return this.partners
          .filter((p) =>
            email !== undefined
              ? p.email?.toLowerCase() === String(email).toLowerCase() && !p.parent_id
              : p.parent_id === parent && p.type === 'delivery',
          )
          .map((p) => {
            const rec = p as unknown as Record<string, unknown>;
            return Object.fromEntries([['id', p.id], ...fields.map((f) => [f, rec[f] ?? false])]);
          });
      }
      case 'res.partner.read': {
        const fields = (params.fields ?? ['id']) as string[];
        return ids.flatMap((id) => {
          const p = this.partners.find((x) => x.id === id);
          if (!p) return [];
          const rec = p as unknown as Record<string, unknown>;
          return [Object.fromEntries([['id', p.id], ...fields.map((f) => [f, rec[f] ?? false])])];
        });
      }
      case 'res.partner.write': {
        const vals = (params.vals ?? {}) as Partial<FakePartner>;
        for (const id of ids) {
          const p = this.partners.find((x) => x.id === id);
          if (!p) throw new PermanentError(`Odoo MissingError: res.partner(${id}) no existe`);
          Object.assign(p, vals);
        }
        return true;
      }
      case 'res.partner.create': {
        const vals = (params.vals_list as Record<string, unknown>[])[0] ?? {};
        const id = this.nextPartnerId++;
        this.partners.push({
          id,
          name: vals.name as string | undefined,
          email: vals.email as string | undefined,
          parent_id: vals.parent_id as number | undefined,
          type: vals.type as string | undefined,
          street: vals.street as string | false | undefined,
          street2: vals.street2 as string | false | undefined,
          zip: vals.zip as string | false | undefined,
          city: vals.city as string | false | undefined,
          country_id: vals.country_id as number | false | undefined,
          phone: vals.phone as string | false | undefined,
        });
        return [id];
      }
      case 'account.payment.method.line.search_read': {
        const name = String(domain.find((d) => d[0] === 'name')?.[2] ?? '').replace(/\\(.)/g, '$1');
        const paymentType = domain.find((d) => d[0] === 'payment_type')?.[2];
        return this.paymentMethodLines
          .filter(
            (m) =>
              m.name.toLowerCase() === name.toLowerCase() &&
              (paymentType === undefined || m.payment_type === paymentType),
          )
          .map((m) => ({ id: m.id }));
      }
      case 'crm.tag.search_read': {
        const name = String(domain.find((d) => d[0] === 'name')?.[2] ?? '').replace(/\\(.)/g, '$1');
        return this.tags
          .filter((t) => t.name.toLowerCase() === name.toLowerCase())
          .map((t) => ({ id: t.id }));
      }
      case 'crm.tag.create': {
        const vals = (params.vals_list as { name: string }[])[0];
        const id = this.nextTagId++;
        this.tags.push({ id, name: vals?.name ?? '' });
        return [id];
      }
      case 'utm.source.search_read':
      case 'utm.medium.search_read':
      case 'utm.campaign.search_read': {
        // =ilike con comodines escapados: igualdad sin distinguir mayúsculas.
        const name = String(domain.find((d) => d[0] === 'name')?.[2] ?? '').replace(/\\(.)/g, '$1');
        const model = key.replace('.search_read', '');
        return (this.utm.get(model) ?? [])
          .filter((r) => r.name.toLowerCase() === name.toLowerCase())
          .map((r) => ({ id: r.id }));
      }
      case 'utm.source.create':
      case 'utm.medium.create':
      case 'utm.campaign.create': {
        const vals = (params.vals_list as { name: string; title?: string }[])[0];
        const model = key.replace('.create', '');
        const id = this.nextUtmId++;
        this.utm.set(model, [...(this.utm.get(model) ?? []), { id, ...vals } as never]);
        return [id];
      }
      default:
        return true;
    }
  }
}
