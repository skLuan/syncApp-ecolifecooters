import { PermanentError } from '../../core/errors.js';
import type {
  Address,
  Attribution,
  Customer,
  Order,
  OrderState,
  Payment,
  ShippingMethod,
  StockLevel,
} from '../../core/model.js';
import type { IdMap } from '../../core/store.js';
import type { TargetAdapter, UpsertResult } from '../../core/target.js';
import {
  fillPartnerAddressGaps,
  type OdooPartnerAddress,
  PARTNER_ADDRESS_FIELDS,
} from './partner-address.js';
import type { OdooTransport } from './transport.js';

export interface OdooAdapterOptions {
  confirmOrders: boolean;
  shippingProductSku: string;
  feeProductSku: string;
  orderRefPrefix: string;
  stockLocationId?: number;
  /** ADR-0023: pasarela WooCommerce → nombre del método de pago entrante en Odoo. */
  paymentMethods?: Record<string, string>;
}

const TARGET = 'odoo';
const SOURCE = 'woocommerce';

type Domain = unknown[];

/** Estados de sale.order que todavía son presupuesto. */
const DRAFT_STATES = new Set(['draft', 'sent']);
type Line = [0, 0, Record<string, unknown>];

/** Campo de sale.order ← modelo UTM de Odoo, para cada dato de `Attribution` (ADR-0025). */
const UTM_FIELDS = {
  source: { field: 'source_id', model: 'utm.source' },
  medium: { field: 'medium_id', model: 'utm.medium' },
  campaign: { field: 'campaign_id', model: 'utm.campaign' },
} as const satisfies Record<keyof Attribution, { field: string; model: string }>;

/**
 * Etiquetas de pasarela en Odoo (`crm.tag`, ADR-0023).
 * Klarna se liquida por Stripe (método de pago Stripe), pero lleva etiqueta propia "Klarna".
 */
const PAYMENT_TAG_NAMES: Readonly<Record<string, string>> = {
  stripe: 'Stripe',
  stripe_klarna: 'Klarna',
  viabill_official: 'ViaBill',
  'ppcp-gateway': 'PayPal',
  bacs: 'Transferencia bancaria',
};

/** ADR-0029: método de recogida en tienda (Cornellà) y etiqueta correspondiente en `crm.tag`. */
export const LOCAL_PICKUP_METHOD_ID = 'local_pickup';
export const LOCAL_PICKUP_TAG_NAME = 'Recogida en tienda';

/** `=ilike` trata `%` y `_` como comodines: se escapan para buscar el nombre exacto. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** "2026-11-10T12:30:00Z" → "2026-11-10 12:30:00" (formato de Odoo, UTC) */
export function toOdooDatetime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function fromOdooDatetime(s: string): Date {
  return new Date(`${s.replace(' ', 'T')}Z`);
}

function formatShippingNote(method: ShippingMethod | undefined): string | null {
  if (!method || (!method.id && !method.title)) return null;
  if (method.id === LOCAL_PICKUP_METHOD_ID) {
    return `Envío: RECOGIDA EN TIENDA — ${method.title} (${method.id})`;
  }
  return method.id ? `Envío: ${method.title} (${method.id})` : `Envío: ${method.title}`;
}

/** Número de nuevo registro: JSON-2 y JSON-RPC pueden devolver id o [id]. */
function firstId(result: number | number[]): number {
  const id = Array.isArray(result) ? result[0] : result;
  if (typeof id !== 'number')
    throw new Error(`Odoo devolvió un id inesperado: ${JSON.stringify(result)}`);
  return id;
}

export class OdooAdapter implements TargetAdapter {
  readonly name = TARGET;
  private countryCache = new Map<string, number | false>();
  private utmCache = new Map<string, number>();
  private paymentMethodCache = new Map<string, number>();
  private tagCache = new Map<string, number>();
  private readonly normalizedPaymentMethods: Record<string, string>;

  constructor(
    private readonly odoo: OdooTransport,
    private readonly idMap: IdMap,
    private readonly opts: OdooAdapterOptions,
  ) {
    this.normalizedPaymentMethods = Object.fromEntries(
      Object.entries(opts.paymentMethods ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v.trim()]),
    );
  }

  async ping(): Promise<void> {
    await this.odoo.call('res.users', 'search_read', {
      domain: [],
      fields: ['id'],
      limit: 1,
    });
  }

  // ---------------------------------------------------------------- pedidos

  async upsertOrder(order: Order): Promise<UpsertResult> {
    const warnings: string[] = [];
    const ref = `${this.opts.orderRefPrefix}${order.number}`;

    // 1) ¿Ya lo sincronizamos? (id_map) · 2) ¿Existe en Odoo aunque no esté en id_map?
    //    (caída entre crear y guardar el mapeo)
    let saleId = await this.findExistingOrder(order, ref);
    const created = saleId === null;

    if (saleId === null) {
      // 3) Productos por SKU, cliente y dirección: todo validado antes del primer create del pedido.
      // 4) Crear el pedido y guardar el mapeo ANTES de cualquier otro paso.
      saleId = await this.createOrder(order, ref, warnings);
      await this.idMap.set('order', SOURCE, order.externalId, TARGET, { targetId: String(saleId) });
    }

    // 5) Llevarlo al estado pedido. También para pedidos que ya existían: así se completa una
    //    confirmación interrumpida y se aplican las cancelaciones posteriores.
    const stateChanged = await this.reconcileState(saleId, order, warnings);

    // 6) Control de totales cuando lo creamos o cambiamos su estado
    if (created || stateChanged) await this.checkTotal(saleId, order, warnings);

    return {
      targetId: String(saleId),
      alreadyExisted: !created,
      warnings,
      ...(stateChanged ? { stateChanged } : {}),
    };
  }

  private async findExistingOrder(order: Order, ref: string): Promise<number | null> {
    const mapped = await this.idMap.get('order', SOURCE, order.externalId, TARGET);
    if (mapped) return Number(mapped.targetId);

    const existing = await this.searchRead<{ id: number }>(
      'sale.order',
      [['client_order_ref', '=', ref]],
      ['id'],
      1,
    );
    if (!existing[0]) return null;
    await this.idMap.set('order', SOURCE, order.externalId, TARGET, {
      targetId: String(existing[0].id),
    });
    return existing[0].id;
  }

  private async createOrder(order: Order, ref: string, warnings: string[]): Promise<number> {
    // Productos por SKU (referencia interna). Si falta uno, no se crea nada.
    const products = await this.resolveProducts(order);

    // Cliente y dirección de envío
    const partnerId = await this.upsertPartner(order.customer);
    const shippingId = order.customer.shipping
      ? await this.createDeliveryAddress(partnerId, order.customer.shipping, order.customer)
      : partnerId;

    // Origen de la venta (Seguimiento), método/etiqueta de pago y etiqueta de recogida (ADR-0029).
    const utm = await this.resolveAttribution(order.attribution, warnings);
    const payment = await this.resolvePayment(order.payment, warnings);
    const pickupTagId = await this.resolveShippingTag(order.shippingMethod, warnings);
    const allTagIds = [
      ...new Set([...payment.tagIds, ...(pickupTagId !== undefined ? [pickupTagId] : [])]),
    ];
    const orderMeta: Record<string, unknown> = {
      ...utm,
      ...(payment.preferredPaymentMethodLineId !== undefined
        ? { preferred_payment_method_line_id: payment.preferredPaymentMethodLineId }
        : {}),
      ...(allTagIds.length ? { tag_ids: [[6, 0, allTagIds]] } : {}),
    };

    // Líneas. Precios SIN IVA: Odoo aplica los impuestos configurados en cada producto.
    const lines: Line[] = order.lines.map((l) => [
      0,
      0,
      {
        product_id: products.get(l.sku),
        name: l.name,
        product_uom_qty: l.quantity,
        price_unit: l.quantity ? l.totalExclTax / l.quantity : 0,
      },
    ]);
    for (const s of order.shipping) {
      lines.push([
        0,
        0,
        {
          product_id: products.get(this.opts.shippingProductSku),
          name: s.name,
          product_uom_qty: 1,
          price_unit: s.totalExclTax,
        },
      ]);
    }
    for (const f of order.fees) {
      lines.push([
        0,
        0,
        {
          product_id: products.get(this.opts.feeProductSku),
          name: f.name,
          product_uom_qty: 1,
          price_unit: f.totalExclTax,
        },
      ]);
    }

    const shippingNote = formatShippingNote(order.shippingMethod);
    const note = [
      `Pedido web #${order.number}`,
      `Pasarela: ${order.payment.title || order.payment.method} (${order.payment.method})`,
      order.payment.transactionId ? `Transacción: ${order.payment.transactionId}` : null,
      shippingNote,
      order.coupons.length ? `Cupones: ${order.coupons.join(', ')}` : null,
      order.customerNote ? `Nota del cliente: ${order.customerNote}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const created = await this.odoo.call<number | number[]>('sale.order', 'create', {
      vals_list: [
        {
          partner_id: partnerId,
          partner_invoice_id: partnerId,
          partner_shipping_id: shippingId,
          client_order_ref: ref,
          origin: `WooCommerce #${order.number}`,
          date_order: toOdooDatetime(order.createdAt),
          note,
          ...orderMeta,
          order_line: lines,
        },
      ],
    });
    return firstId(created);
  }

  /**
   * Transiciones permitidas (ver D11):
   *  - confirmed: draft/sent → sale. Un pedido cancelado en Odoo NO se reabre (job viejo o
   *    decisión manual en Odoo): solo se avisa.
   *  - cancelled: draft/sent/sale → cancel. Si Odoo no lo cancela (bloqueado, facturado),
   *    es un error permanente: una persona tiene que decidir.
   */
  private async reconcileState(
    saleId: number,
    order: Order,
    warnings: string[],
  ): Promise<OrderState | undefined> {
    const current = await this.readOrderState(saleId);

    if (order.state === 'confirmed') {
      if (current === 'cancel') {
        warnings.push(
          `El pedido está cancelado en Odoo y WooCommerce dice "${order.status}". No se reabre automáticamente: revísalo a mano.`,
        );
        return undefined;
      }
      if (!this.opts.confirmOrders || !DRAFT_STATES.has(current)) return undefined;
      await this.odoo.call('sale.order', 'action_confirm', {}, [saleId]);
      // action_confirm pone date_order = ahora; para contabilidad cuenta la fecha de compra.
      await this.odoo.call(
        'sale.order',
        'write',
        { vals: { date_order: toOdooDatetime(order.createdAt) } },
        [saleId],
      );
      return 'confirmed';
    }

    if (order.state === 'cancelled') {
      if (current === 'cancel') return undefined;
      // Sin este contexto, Odoo devuelve el asistente de cancelación y NO cancela.
      await this.odoo.call(
        'sale.order',
        'action_cancel',
        { context: { disable_cancel_warning: true } },
        [saleId],
      );
      const after = await this.readOrderState(saleId);
      if (after !== 'cancel') {
        throw new PermanentError(
          `Odoo no canceló el pedido ${saleId} (estado "${after}"). Cancélalo a mano en Odoo.`,
        );
      }
      return 'cancelled';
    }

    return undefined;
  }

  private async readOrderState(saleId: number): Promise<string> {
    const [row] = await this.odoo.call<{ state: string }[]>(
      'sale.order',
      'read',
      { fields: ['state'] },
      [saleId],
    );
    if (!row) throw new PermanentError(`El pedido ${saleId} ya no existe en Odoo`);
    return row.state;
  }

  /** El total de Odoo debe coincidir con lo cobrado en la tienda. */
  private async checkTotal(saleId: number, order: Order, warnings: string[]): Promise<void> {
    const [saved] = await this.odoo.call<{ amount_total: number }[]>(
      'sale.order',
      'read',
      { fields: ['amount_total'] },
      [saleId],
    );
    // Sin importe no hay nada que comparar (en dry-run, Odoo no ha calculado el pedido).
    if (typeof saved?.amount_total !== 'number') return;
    const diff = Math.abs(saved.amount_total - order.total);
    if (diff > 0.01) {
      warnings.push(
        `Total distinto: Odoo ${saved.amount_total} vs WooCommerce ${order.total} (dif. ${diff.toFixed(2)}). Revisar impuestos/redondeo.`,
      );
    }
  }

  // ---------------------------------------------------------------- stock

  async fetchStockChanges(since: Date): Promise<{ levels: StockLevel[]; cursor: Date }> {
    const domain: Domain = [
      ['write_date', '>', toOdooDatetime(since)],
      ['location_id.usage', '=', 'internal'],
    ];
    if (this.opts.stockLocationId)
      domain.push(['location_id', 'child_of', this.opts.stockLocationId]);

    const quants = await this.searchRead<{ product_id: [number, string]; write_date: string }>(
      'stock.quant',
      domain,
      ['product_id', 'write_date'],
    );
    if (quants.length === 0) return { levels: [], cursor: since };

    const cursor = new Date(
      Math.max(since.getTime(), ...quants.map((q) => fromOdooDatetime(q.write_date).getTime())),
    );

    const productIds = [...new Set(quants.map((q) => q.product_id[0]))];
    const context = this.opts.stockLocationId ? { location: this.opts.stockLocationId } : undefined;
    // free_qty = disponible (a mano − reservado). Ver README: requiere confirmar pedidos en Odoo.
    const products = await this.odoo.call<{ default_code: string | false; free_qty: number }[]>(
      'product.product',
      'read',
      { fields: ['default_code', 'free_qty'], ...(context ? { context } : {}) },
      productIds,
    );

    const levels = products
      .filter((p): p is { default_code: string; free_qty: number } => Boolean(p.default_code))
      .map((p) => ({ sku: p.default_code, quantity: Math.max(0, Math.floor(p.free_qty)) }));

    return { levels, cursor };
  }

  // ---------------------------------------------------------------- helpers

  private searchRead<T>(model: string, domain: Domain, fields: string[], limit?: number) {
    return this.odoo.call<T[]>(model, 'search_read', {
      domain,
      fields,
      ...(limit ? { limit } : {}),
    });
  }

  private async resolveProducts(order: Order): Promise<Map<string, number>> {
    const skus = new Set(order.lines.map((l) => l.sku));
    if (order.shipping.length) skus.add(this.opts.shippingProductSku);
    if (order.fees.length) skus.add(this.opts.feeProductSku);

    const found = await this.searchRead<{ id: number; default_code: string }>(
      'product.product',
      [['default_code', 'in', [...skus]]],
      ['id', 'default_code'],
    );
    const map = new Map(found.map((p) => [p.default_code, p.id]));
    const missing = [...skus].filter((s) => !map.has(s));
    if (missing.length) {
      throw new PermanentError(
        `SKU no encontrado en Odoo (Referencia interna): ${missing.join(', ')}. Créalo o corrige el SKU y reintenta.`,
      );
    }
    return map;
  }

  /**
   * IDs de utm.source/medium/campaign para el pedido. Busca por nombre sin distinguir
   * mayúsculas (también entre los archivados) y crea los que falten. Un error permanente
   * (p. ej. sin permiso sobre UTM) solo se avisa: el origen no justifica perder el pedido.
   */
  private async resolveAttribution(
    attribution: Attribution | undefined,
    warnings: string[],
  ): Promise<Record<string, number>> {
    const vals: Record<string, number> = {};
    if (!attribution) return vals;
    for (const key of Object.keys(UTM_FIELDS) as (keyof Attribution)[]) {
      const name = attribution[key];
      if (!name) continue;
      const { field, model } = UTM_FIELDS[key];
      try {
        vals[field] = await this.utmId(model, name);
      } catch (err) {
        if (!(err instanceof PermanentError)) throw err;
        warnings.push(`No se pudo asignar ${model} "${name}": ${err.message}`);
      }
    }
    return vals;
  }

  private async utmId(model: string, name: string): Promise<number> {
    const cacheKey = `${model}|${name.toLowerCase()}`;
    const cached = this.utmCache.get(cacheKey);
    if (cached !== undefined) return cached;

    // active_test: false → reutiliza un medio archivado en vez de crear "google [2]".
    const [found] = await this.odoo.call<{ id: number }[]>(model, 'search_read', {
      domain: [['name', '=ilike', escapeLike(name)]],
      fields: ['id'],
      limit: 1,
      context: { active_test: false },
    });
    let id = found?.id;
    if (id === undefined) {
      // utm.campaign exige también `title` (el nombre visible).
      const vals = model === 'utm.campaign' ? { name, title: name } : { name };
      id = firstId(await this.odoo.call<number | number[]>(model, 'create', { vals_list: [vals] }));
    }
    // No cachear IDs negativos de dry-run: cada pedido simulado empieza limpio (ADR-0027).
    if (id > 0) this.utmCache.set(cacheKey, id);
    return id;
  }

  /**
   * Método de pago (`preferred_payment_method_line_id`) y etiqueta de pasarela (`tag_ids`)
   * en el pedido de venta (ADR-0023). Si la pasarela no está en `ODOO_PAYMENT_METHODS` o falta
   * el registro/permiso en Odoo, el pedido se crea igual y se añade un aviso.
   */
  private async resolvePayment(
    payment: Payment,
    warnings: string[],
  ): Promise<{ preferredPaymentMethodLineId?: number; tagIds: number[] }> {
    const gateway = payment.method.trim().toLowerCase();
    if (!gateway) return { tagIds: [] };

    let preferredPaymentMethodLineId: number | undefined;
    const tagIds: number[] = [];
    const hasConfiguredMethods = Object.keys(this.normalizedPaymentMethods).length > 0;

    if (hasConfiguredMethods) {
      // Klarna liquida por Stripe: si no tiene entrada propia, hereda el método de "stripe".
      const methodName =
        this.normalizedPaymentMethods[gateway] ??
        (gateway === 'stripe_klarna' ? this.normalizedPaymentMethods.stripe : undefined);

      if (!methodName) {
        warnings.push(
          `Pasarela "${payment.method}" sin método de pago configurado en ODOO_PAYMENT_METHODS.`,
        );
      } else {
        try {
          const lineId = await this.paymentMethodLineId(methodName);
          if (lineId !== null) {
            preferredPaymentMethodLineId = lineId;
          } else {
            warnings.push(
              `Método de pago "${methodName}" no encontrado en Odoo (account.payment.method.line entrante).`,
            );
          }
        } catch (err) {
          if (!(err instanceof PermanentError)) throw err;
          warnings.push(`No se pudo asignar el método de pago "${methodName}": ${err.message}`);
        }
      }
    }

    const tagName =
      PAYMENT_TAG_NAMES[gateway] ?? this.normalizedPaymentMethods[gateway] ?? payment.method.trim();
    if (tagName) {
      try {
        tagIds.push(await this.crmTagId(tagName));
      } catch (err) {
        if (!(err instanceof PermanentError)) throw err;
        warnings.push(`No se pudo asignar la etiqueta "${tagName}": ${err.message}`);
      }
    }

    return {
      ...(preferredPaymentMethodLineId !== undefined ? { preferredPaymentMethodLineId } : {}),
      tagIds,
    };
  }

  /** ADR-0029: etiqueta "Recogida en tienda" si el pedido es `local_pickup`. No bloquea el pedido. */
  private async resolveShippingTag(
    shippingMethod: ShippingMethod | undefined,
    warnings: string[],
  ): Promise<number | undefined> {
    if (shippingMethod?.id !== LOCAL_PICKUP_METHOD_ID) return undefined;
    try {
      return await this.crmTagId(LOCAL_PICKUP_TAG_NAME);
    } catch (err) {
      if (!(err instanceof PermanentError)) throw err;
      warnings.push(`No se pudo asignar la etiqueta "${LOCAL_PICKUP_TAG_NAME}": ${err.message}`);
      return undefined;
    }
  }

  private async paymentMethodLineId(name: string): Promise<number | null> {
    const cacheKey = name.toLowerCase();
    const cached = this.paymentMethodCache.get(cacheKey);
    if (cached !== undefined) return cached;

    // En Odoo 20, sale.order.preferred_payment_method_line_id exige payment_type = 'inbound'.
    const [found] = await this.odoo.call<{ id: number }[]>(
      'account.payment.method.line',
      'search_read',
      {
        domain: [
          ['name', '=ilike', escapeLike(name)],
          ['payment_type', '=', 'inbound'],
        ],
        fields: ['id'],
        limit: 1,
      },
    );
    const id = found?.id ?? null;
    if (id !== null && id > 0) this.paymentMethodCache.set(cacheKey, id);
    return id;
  }

  private async crmTagId(name: string): Promise<number> {
    const cacheKey = name.toLowerCase();
    const cached = this.tagCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const [found] = await this.odoo.call<{ id: number }[]>('crm.tag', 'search_read', {
      domain: [['name', '=ilike', escapeLike(name)]],
      fields: ['id'],
      limit: 1,
      context: { active_test: false },
    });
    let id = found?.id;
    if (id === undefined) {
      id = firstId(
        await this.odoo.call<number | number[]>('crm.tag', 'create', { vals_list: [{ name }] }),
      );
    }
    if (id > 0) this.tagCache.set(cacheKey, id);
    return id;
  }

  private async countryId(code: string): Promise<number | false> {
    if (!code) return false;
    const cached = this.countryCache.get(code);
    if (cached !== undefined) return cached;
    const rows = await this.searchRead<{ id: number }>(
      'res.country',
      [['code', '=', code]],
      ['id'],
      1,
    );
    const id = rows[0]?.id ?? false;
    this.countryCache.set(code, id);
    return id;
  }

  private async addressVals(a: Address) {
    return {
      street: a.line1 || false,
      street2: a.line2 || false,
      city: a.city || false,
      zip: a.postcode || false,
      country_id: await this.countryId(a.country),
    };
  }

  /**
   * Busca el cliente por email; si ya existe, rellena solo los campos de dirección vacíos sin
   * sobrescribir datos editados en Odoo (ADR-0026). Si no existe, lo crea.
   */
  private async upsertPartner(c: Customer): Promise<number> {
    const mapped = await this.idMap.get('customer', SOURCE, c.email, TARGET);
    if (mapped) {
      const id = Number(mapped.targetId);
      const [row] = await this.odoo.call<OdooPartnerAddress[]>(
        'res.partner',
        'read',
        { fields: ['id', ...PARTNER_ADDRESS_FIELDS] },
        [id],
      );
      if (row) {
        await fillPartnerAddressGaps(this.odoo, row, c, (code) => this.countryId(code));
      }
      return id;
    }

    const found = await this.searchRead<OdooPartnerAddress>(
      'res.partner',
      [
        ['email', '=ilike', c.email],
        ['parent_id', '=', false],
      ],
      ['id', ...PARTNER_ADDRESS_FIELDS],
      1,
    );
    let id: number;
    if (found[0]) {
      id = found[0].id;
      await fillPartnerAddressGaps(this.odoo, found[0], c, (code) => this.countryId(code));
    } else {
      const created = await this.odoo.call<number | number[]>('res.partner', 'create', {
        vals_list: [
          {
            name: c.billing.company || c.name,
            is_company: Boolean(c.billing.company),
            email: c.email,
            phone: c.phone || false,
            vat: c.vat || false,
            ...(await this.addressVals(c.billing)),
          },
        ],
      });
      id = firstId(created);
    }
    await this.idMap.set('customer', SOURCE, c.email, TARGET, { targetId: String(id) });
    return id;
  }

  /** Reutiliza la dirección de envío si el cliente ya la tiene; si no, la crea. */
  private async createDeliveryAddress(parentId: number, a: Address, c: Customer): Promise<number> {
    const existing = await this.searchRead<{ id: number }>(
      'res.partner',
      [
        ['parent_id', '=', parentId],
        ['type', '=', 'delivery'],
        ['street', '=ilike', a.line1],
        ['zip', '=', a.postcode],
      ],
      ['id'],
      1,
    );
    if (existing[0]) return existing[0].id;

    const created = await this.odoo.call<number | number[]>('res.partner', 'create', {
      vals_list: [
        {
          parent_id: parentId,
          type: 'delivery',
          name: `${a.firstName} ${a.lastName}`.trim() || c.name,
          phone: a.phone || c.phone || false,
          ...(await this.addressVals(a)),
        },
      ],
    });
    return firstId(created);
  }
}
