import { PermanentError } from '../../core/errors.js';
import type {
  Address,
  Attribution,
  ChargeLine,
  Order,
  OrderState,
  ShippingMethod,
} from '../../core/model.js';
import { type WooAddress, type WooOrder, WooOrderSchema } from './types.js';

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Estados de WooCommerce que tienen equivalente en el modelo común.
 * Cualquier otro (pending, on-hold, failed, refunded…) no se puede sincronizar.
 */
export const WOO_STATUS_TO_STATE: Readonly<Record<string, OrderState>> = {
  processing: 'confirmed',
  completed: 'confirmed',
  cancelled: 'cancelled',
};

export function wooStatusToState(status: string): OrderState | null {
  return Object.hasOwn(WOO_STATUS_TO_STATE, status) ? (WOO_STATUS_TO_STATE[status] ?? null) : null;
}

function toAddress(a: WooAddress): Address {
  return {
    firstName: a.first_name,
    lastName: a.last_name,
    company: a.company || undefined,
    line1: a.address_1,
    line2: a.address_2 || undefined,
    city: a.city,
    postcode: a.postcode,
    state: a.state || undefined,
    country: a.country.toUpperCase(),
    phone: a.phone || undefined,
    email: a.email || undefined,
  };
}

function sameAddress(a: WooAddress, b: WooAddress): boolean {
  const keys = [
    'first_name',
    'last_name',
    'address_1',
    'address_2',
    'city',
    'postcode',
    'country',
  ] as const;
  return keys.every((k) => a[k].toLowerCase() === b[k].toLowerCase());
}

function findVat(order: WooOrder, metaKeys: string[]): string | undefined {
  for (const key of metaKeys) {
    const meta = order.meta_data.find((m) => m.key === key);
    if (typeof meta?.value === 'string' && meta.value.trim())
      return meta.value.trim().toUpperCase();
  }
  return undefined;
}

/**
 * Pedidos creados antes de activar el IVA en WooCommerce (D13): su total ya incluía el IVA,
 * pero no lo desglosan. Se convierten a base imponible solo si son anteriores a `until`
 * Y no traen impuestos; un pedido con IVA 0 legítimo posterior al corte no se toca.
 */
export interface LegacyVatOptions {
  until: Date;
  /** Tipo con el que se descuenta el IVA incluido, ej. 0.21 */
  rate: number;
  /** SKU sin IVA (ej. la matrícula DGT): su importe ya era la base y no se convierte. */
  exemptSkus?: string[];
}

export interface WooMapperOptions {
  vatMetaKeys: string[];
  legacyVat?: LegacyVatOptions;
}

function isLegacyVatIncluded(o: WooOrder, legacy: LegacyVatOptions | undefined): boolean {
  if (!legacy || !o.date_created_gmt) return false;
  const created = new Date(`${o.date_created_gmt}Z`);
  return created < legacy.until && o.total_tax === 0 && o.tax_lines.length === 0;
}

/** Prefijo de las metas de *order attribution* de WooCommerce. */
const ATTRIBUTION_PREFIX = '_wc_order_attribution_';
/** Longitud máxima de un valor UTM: evita llenar Odoo de nombres basura. */
const UTM_MAX_LENGTH = 64;
/** Valores de relleno de WooCommerce que no son un origen real. */
const UTM_PLACEHOLDERS = new Set(['(direct)', '(none)', '(not set)', '(admin)', '(unknown)']);
/** Medio cuando la visita no trae `utm_medium` (ADR-0025). `utm` y `unknown` no dicen nada. */
const SOURCE_TYPE_MEDIUM: Readonly<Record<string, string>> = {
  organic: 'organic',
  referral: 'referral',
  typein: 'direct',
  admin: 'admin',
  mobile_app: 'app',
};

/** Minúsculas y espacios colapsados, para no tener "Google" y "google" en Odoo. */
export function normalizeUtm(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, UTM_MAX_LENGTH).trim();
  return v && !UTM_PLACEHOLDERS.has(v) ? v : undefined;
}

function referrerDomain(referrer: unknown): string | undefined {
  if (typeof referrer !== 'string' || !referrer.trim()) return undefined;
  try {
    return normalizeUtm(new URL(referrer.trim()).hostname.replace(/^www\./, ''));
  } catch {
    return undefined;
  }
}

/**
 * Origen de la venta (ADR-0025). Usa los UTM; si faltan, el medio sale de `source_type`
 * y el origen, del dominio de `referrer`. No lee `user_agent` ni otros datos del dispositivo.
 */
export function wooAttribution(o: WooOrder): Attribution | undefined {
  const meta = (name: string) =>
    o.meta_data.find((m) => m.key === `${ATTRIBUTION_PREFIX}${name}`)?.value;
  const sourceType = normalizeUtm(meta('source_type'));
  const attribution: Attribution = {
    source: normalizeUtm(meta('utm_source')) ?? referrerDomain(meta('referrer')),
    medium:
      normalizeUtm(meta('utm_medium')) ??
      (sourceType && Object.hasOwn(SOURCE_TYPE_MEDIUM, sourceType)
        ? SOURCE_TYPE_MEDIUM[sourceType]
        : undefined),
    campaign: normalizeUtm(meta('utm_campaign')),
  };
  const present = Object.fromEntries(
    Object.entries(attribution).filter(([, v]) => v !== undefined),
  ) as Attribution;
  return Object.keys(present).length ? present : undefined;
}

/** Convierte el JSON crudo del webhook/REST de WooCommerce al modelo común. */
export function wooOrderToOrder(raw: unknown, opts: WooMapperOptions): Order {
  const parsed = WooOrderSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PermanentError(`Pedido WooCommerce con formato inesperado: ${parsed.error.message}`);
  }
  const o = parsed.data;

  const email = (o.billing.email ?? '').toLowerCase();
  if (!email) throw new PermanentError(`Pedido ${o.number} sin email de facturación`);

  const billing = toAddress(o.billing);
  const hasShipping = o.shipping.address_1 !== '' && !sameAddress(o.billing, o.shipping);
  const name =
    `${o.billing.first_name} ${o.billing.last_name}`.trim() || o.billing.company || email;

  // D13: en pedidos antiguos, `total` es precio con IVA incluido → base = total / (1 + tipo).
  // `order.total` no cambia: el control de totales del adaptador valida la conversión.
  const legacy = isLegacyVatIncluded(o, opts.legacyVat);
  const rate = opts.legacyVat?.rate ?? 0;
  const exempt = new Set(opts.legacyVat?.exemptSkus ?? []);
  const amounts = (total: number, tax: number, sku?: string) => {
    if (!legacy || (sku && exempt.has(sku))) {
      return { totalExclTax: round2(total), totalTax: round2(tax) };
    }
    const base = round2(total / (1 + rate));
    return { totalExclTax: base, totalTax: round2(total - base) };
  };
  const charge = (name: string, total: number, tax: number): ChargeLine => ({
    name,
    ...amounts(total, tax),
  });
  const lines = o.line_items.map((li) => ({
    externalId: String(li.id),
    sku: li.sku,
    name: li.name,
    quantity: li.quantity,
    ...amounts(li.total, li.total_tax, li.sku),
  }));
  const shipping = o.shipping_lines
    .filter((s) => s.total !== 0 || s.total_tax !== 0)
    .map((s) => charge(s.method_title || 'Envío', s.total, s.total_tax));
  const primaryShipping = o.shipping_lines.find((s) => s.method_id || s.method_title);
  const shippingMethod: ShippingMethod | undefined = primaryShipping
    ? {
        id: primaryShipping.method_id.toLowerCase(),
        title: primaryShipping.method_title || primaryShipping.method_id,
      }
    : undefined;
  const fees = o.fee_lines.map((f) => charge(f.name || 'Cargo', f.total, f.total_tax));
  const totalTax = legacy
    ? round2([...lines, ...shipping, ...fees].reduce((s, l) => s + l.totalTax, 0))
    : round2(o.total_tax);

  return {
    source: 'woocommerce',
    externalId: String(o.id),
    number: o.number,
    status: o.status,
    state: wooStatusToState(o.status),
    currency: o.currency,
    createdAt: o.date_created_gmt ? `${o.date_created_gmt}Z` : new Date().toISOString(),
    customer: {
      externalId: o.customer_id ? String(o.customer_id) : undefined,
      email,
      name,
      phone: o.billing.phone || undefined,
      vat: findVat(o, opts.vatMetaKeys),
      billing,
      shipping: hasShipping ? toAddress(o.shipping) : undefined,
    },
    lines,
    shipping,
    ...(shippingMethod ? { shippingMethod } : {}),
    fees,
    coupons: o.coupon_lines.map((c) => c.code).filter(Boolean),
    payment: {
      method: o.payment_method,
      title: o.payment_method_title,
      transactionId: o.transaction_id || undefined,
    },
    discountTotal: legacy ? round2(o.discount_total / (1 + rate)) : round2(o.discount_total),
    totalTax,
    total: round2(o.total),
    customerNote: o.customer_note || undefined,
    attribution: wooAttribution(o),
  };
}
