/**
 * Anonimiza un pedido de WooCommerce para usarlo como fixture (RGPD).
 *
 * Funciona por LISTA BLANCA: solo se copian los campos listados aquí. Cualquier campo nuevo
 * que añada un plugin se descarta, salvo que alguien lo añada a propósito. Se conservan
 * importes, productos, estados, pasarela y la forma de meta_data; se sustituyen nombre,
 * email, teléfono, dirección, empresa, NIF, IP, ids de transacción y números de factura.
 */

type Json = Record<string, unknown>;

/** Campos de nivel superior que se copian tal cual (no contienen datos personales). */
const KEEP_TOP = [
  'parent_id',
  'status',
  'currency',
  'version',
  'prices_include_tax',
  'date_created_gmt',
  'date_modified_gmt',
  'date_paid_gmt',
  'date_completed_gmt',
  'discount_total',
  'discount_tax',
  'shipping_total',
  'shipping_tax',
  'cart_tax',
  'total',
  'total_tax',
  'payment_method',
  'payment_method_title',
  'created_via',
  'tax_lines',
  'fee_lines',
  'coupon_lines',
  'refunds',
] as const;

/** Metas del pedido que se conservan con su valor. El resto se descarta. */
const KEEP_ORDER_META = new Set([
  'viabill_status',
  'is_vat_exempt',
  '_wc_order_attribution_source_type',
  '_wc_order_attribution_utm_source',
  '_wc_order_attribution_utm_medium',
  '_wc_order_attribution_device_type',
  '_stripe_currency',
  '_stripe_charge_captured',
  '_stripe_upe_payment_type',
  '_ppcp_paypal_intent',
  '_ppcp_paypal_payment_mode',
  '_ppcp_paypal_payment_source',
]);

/** Metas cuyo valor es un NIF/CIF: se conservan con un valor ficticio válido en forma. */
const VAT_META = /(^|_)(billing_)?(nif|cif|vat|dni)$/i;

/** Metas de línea que se conservan (opciones de producto, instalación en taller). */
const KEEP_LINE_META = new Set([
  'Instalación en taller',
  'Instalar en patinete',
  '_ecolife_from_customizer',
  '_ecolife_install_cost',
  '_ecolife_requires_install',
  'color',
  'colores',
  'elige-tu-modelo-de-patinete',
  'escoge-el-color',
  'seleccionar-tipo',
  'talla',
]);

const ADDRESS_KEYS = ['first_name', 'last_name', 'address_1', 'address_2', 'city', 'postcode'];

function sameAddress(a: Json, b: Json): boolean {
  return ADDRESS_KEYS.every(
    (k) => String(a[k] ?? '').toLowerCase() === String(b[k] ?? '').toLowerCase(),
  );
}

/** Conserva la provincia (dos primeras cifras del CP) y cambia el resto. */
function fakePostcode(cp: unknown): string {
  const s = String(cp ?? '');
  return /^\d{5}$/.test(s) ? `${s.slice(0, 2)}001` : s ? '00001' : '';
}

function fakeAddress(a: Json, n: number, kind: 'billing' | 'shipping'): Json {
  const filled = (v: unknown, fake: string) => (String(v ?? '').trim() ? fake : '');
  const out: Json = {
    first_name: filled(a.first_name, 'Cliente'),
    last_name: filled(a.last_name, `Prueba ${n}`),
    company: filled(a.company, `Empresa Prueba ${n} SL`),
    address_1: filled(a.address_1, kind === 'billing' ? `Calle Falsa ${n}` : `Avenida Prueba ${n}`),
    address_2: filled(a.address_2, '1º A'),
    city: filled(a.city, kind === 'billing' ? 'Barcelona' : 'Cornellà de Llobregat'),
    state: a.state ?? '',
    postcode: fakePostcode(a.postcode),
    country: a.country ?? '',
  };
  if ('email' in a) out.email = filled(a.email, `cliente-${n}@example.com`);
  if ('phone' in a) out.phone = filled(a.phone, '+34600000000');
  return out;
}

function keepMeta(meta: unknown, keep: Set<string>, vat = false): Json[] {
  if (!Array.isArray(meta)) return [];
  return (meta as Json[])
    .filter((m) => keep.has(String(m.key)) || (vat && VAT_META.test(String(m.key))))
    .map((m, i) => ({
      id: i + 1,
      key: m.key,
      value: vat && VAT_META.test(String(m.key)) && m.value ? '00000000T' : m.value,
    }));
}

/**
 * @param raw pedido tal como lo devuelve la REST API v3
 * @param n número del caso: da ids y nombres ficticios estables (pedido 90000 + n)
 */
export function anonymizeWooOrder(raw: Json, n: number): Json {
  const out: Json = { id: 90_000 + n, number: String(90_000 + n) };
  for (const k of KEEP_TOP) if (k in raw) out[k] = raw[k];

  out.customer_id = 0;
  out.customer_note = String(raw.customer_note ?? '').trim() ? 'Nota de prueba del cliente' : '';
  const tx = String(raw.transaction_id ?? '');
  // Solo se conserva un prefijo corto de tipo (pi_, ch_…); nunca el id en sí.
  const prefix = /^([a-z]{1,4})_/i.exec(tx)?.[1];
  out.transaction_id = tx ? `${prefix ? `${prefix}_` : ''}TEST${n}` : '';

  const billing = (raw.billing ?? {}) as Json;
  const shipping = (raw.shipping ?? {}) as Json;
  out.billing = fakeAddress(billing, n, 'billing');
  out.shipping = sameAddress(billing, shipping)
    ? { ...(out.billing as Json), email: undefined }
    : fakeAddress(shipping, n, 'shipping');
  delete (out.shipping as Json).email;

  out.line_items = ((raw.line_items ?? []) as Json[]).map((l, i) => ({
    id: (90_000 + n) * 100 + i + 1,
    name: l.name,
    product_id: l.product_id,
    variation_id: l.variation_id,
    quantity: l.quantity,
    tax_class: l.tax_class,
    subtotal: l.subtotal,
    subtotal_tax: l.subtotal_tax,
    total: l.total,
    total_tax: l.total_tax,
    taxes: l.taxes,
    sku: l.sku,
    price: l.price,
    meta_data: keepMeta(l.meta_data, KEEP_LINE_META),
  }));
  out.shipping_lines = ((raw.shipping_lines ?? []) as Json[]).map((s) => ({
    method_title: s.method_title,
    method_id: s.method_id,
    total: s.total,
    total_tax: s.total_tax,
    taxes: s.taxes,
  }));
  out.meta_data = keepMeta(raw.meta_data, KEEP_ORDER_META, true);
  if (raw.wpo_wcpdf_invoice_number) out.wpo_wcpdf_invoice_number = `TEST-${n}`;
  return out;
}

/**
 * Valores personales del pedido original que NO pueden aparecer en el fixture.
 * Se usa como comprobación final antes de escribir el archivo.
 */
export function personalValues(raw: Json): string[] {
  const vals: string[] = [];
  for (const kind of ['billing', 'shipping'] as const) {
    const a = (raw[kind] ?? {}) as Json;
    for (const k of [
      'first_name',
      'last_name',
      'company',
      'address_1',
      'address_2',
      'email',
      'phone',
    ]) {
      const v = String(a[k] ?? '').trim();
      if (v.length >= 3) vals.push(v);
    }
  }
  for (const k of [
    'customer_ip_address',
    'customer_user_agent',
    'transaction_id',
    'order_key',
    'customer_note',
  ]) {
    const v = String(raw[k] ?? '').trim();
    if (v.length >= 3) vals.push(v);
  }
  for (const m of (raw.meta_data ?? []) as Json[]) {
    if (
      /email|payer|customer_id|intent_id|source_id|order_id|(^|_)ip(_|$)|ip_address|user_agent/i.test(
        String(m.key),
      )
    ) {
      const v = String(m.value ?? '').trim();
      if (v.length >= 3) vals.push(v);
    }
  }
  return [...new Set(vals)];
}

/** Devuelve los valores personales que se hayan colado en el fixture (debería ser []). */
export function leakedValues(raw: Json, fixture: Json): string[] {
  const text = JSON.stringify(fixture).toLowerCase();
  return personalValues(raw).filter((v) => text.includes(v.toLowerCase()));
}
