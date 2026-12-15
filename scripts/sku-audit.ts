/**
 * Auditoría de SKU entre WooCommerce y Odoo. SOLO LECTURA en los dos lados (GET y search_read).
 *
 *   npx tsx scripts/sku-audit.ts [desde] [hasta]     (fechas de pedidos, UTC; por defecto noviembre)
 *
 * Comprueba lo que necesita `resolveProducts` del adaptador para no mandar pedidos a `dead`:
 *  - productos y variaciones de WooCommerce sin SKU, con SKU repetido o con espacios;
 *  - SKU de WooCommerce sin producto activo en Odoo (Referencia interna, coincidencia exacta);
 *  - Referencias internas repetidas en Odoo;
 *  - productos de servicio (envío y cargos) y los SKU de los pedidos del rango;
 *  - impuestos de venta de los productos en Odoo (D12: sin IVA);
 *  - si /products?sku= de WooCommerce encuentra variaciones (TODO de la sincronización de stock).
 * No imprime datos de clientes: solo productos, SKU e ids.
 */
import { odooFromEnv, wooClientFromEnv } from './lib/env.js';

interface WooProduct {
  id: number;
  name: string;
  sku: string;
  status: string;
  type: string;
  tax_status?: string;
  tax_class?: string;
  variations?: number[];
}
interface WooItem {
  id: number;
  parentId: number;
  name: string;
  sku: string;
  status: string;
  /** taxable | shipping | none */
  taxStatus: string;
  /** '' = estándar (21 %), reduced-rate, zero-rate… (ya resuelto el 'parent' de las variaciones) */
  taxClass: string;
}
interface OdooProduct {
  id: number;
  default_code: string | false;
  name: string;
  active: boolean;
  type: string;
  sale_ok: boolean;
  taxes_id: number[];
}

const [after = '2026-11-01', before = '2026-12-01'] = process.argv.slice(2);
const woo = wooClientFromEnv();
const { odoo, url, shippingSku, feeSku } = odooFromEnv();

const section = (t: string) => console.log(`\n${t}`);
const list = (xs: string[], max = 40) => {
  for (const x of xs.slice(0, max)) console.log(`    ${x}`);
  if (xs.length > max) console.log(`    … y ${xs.length - max} más`);
};
const label = (i: WooItem) =>
  `${i.parentId ? `${i.parentId}/${i.id}` : i.id} ${i.name}${i.status === 'publish' ? '' : ` [${i.status}]`}`;

// -------------------------------------------- Odoo (primero: falla rápido)
const version = await fetch(`${url.replace(/\/$/, '')}/web/webclient/version_info`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: {} }),
})
  .then((r) => r.json() as Promise<{ result?: { server_version?: string } }>)
  .then((j) => j.result?.server_version ?? '?')
  .catch(() => '?');

const odooProducts = await odoo.call<OdooProduct[]>('product.product', 'search_read', {
  domain: [
    ['default_code', '!=', false],
    ['active', 'in', [true, false]],
  ],
  fields: ['id', 'default_code', 'name', 'active', 'type', 'sale_ok', 'taxes_id'],
});
const active = new Map<string, OdooProduct[]>();
const archived = new Map<string, OdooProduct>();
for (const p of odooProducts) {
  const code = p.default_code as string;
  if (p.active) active.set(code, [...(active.get(code) ?? []), p]);
  else archived.set(code, p);
}
const norm = (s: string) => s.trim().toUpperCase();
const activeByNorm = new Map([...active.keys()].map((k) => [norm(k), k]));

// ------------------------------------------------------------- WooCommerce
async function pages<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const batch = await woo.request<T[]>('GET', `${path}${sep}per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

const products = await pages<WooProduct>('/products?status=any');
const items: WooItem[] = [];
const simple = products.filter((p) => p.type !== 'variable');
const variable = products.filter((p) => p.type === 'variable');
for (const p of simple) {
  items.push({
    id: p.id,
    parentId: 0,
    name: p.name,
    sku: p.sku ?? '',
    status: p.status,
    taxStatus: p.tax_status ?? 'taxable',
    taxClass: p.tax_class ?? '',
  });
}
// Variaciones en paralelo (de 6 en 6): de uno en uno tarda varios minutos.
for (let i = 0; i < variable.length; i += 6) {
  const chunk = variable.slice(i, i + 6);
  const all = await Promise.all(
    chunk.map((p) => pages<WooProduct>(`/products/${p.id}/variations`)),
  );
  chunk.forEach((p, k) => {
    for (const v of all[k] ?? []) {
      const attrs = (v as unknown as { attributes?: { option: string }[] }).attributes ?? [];
      items.push({
        id: v.id,
        parentId: p.id,
        name: `${p.name}${attrs.length ? ` — ${attrs.map((a) => a.option).join(', ')}` : ''}`,
        sku: v.sku ?? '',
        status: p.status === 'publish' ? v.status : p.status,
        taxStatus: v.tax_status ?? p.tax_status ?? 'taxable',
        taxClass:
          v.tax_class === 'parent' || v.tax_class === undefined ? (p.tax_class ?? '') : v.tax_class,
      });
    }
  });
}

// ------------------------------------------------------------------ informe
console.log(`Odoo ${version} · ${odooProducts.length} productos con Referencia interna`);
console.log(
  `WooCommerce: ${products.length} productos → ${items.length} artículos vendibles (simples + variaciones)`,
);

const live = items.filter((i) => i.status === 'publish');
section('WooCommerce: SKU');
const noSku = items.filter((i) => !i.sku);
console.log(
  `  sin SKU: ${noSku.length} (${noSku.filter((i) => i.status === 'publish').length} publicados)`,
);
list(noSku.map(label));
const spaced = items.filter((i) => i.sku && i.sku !== i.sku.trim());
if (spaced.length) {
  console.log(`  con espacios al principio o al final: ${spaced.length}`);
  list(spaced.map((i) => `"${i.sku}" ${label(i)}`));
}
const bySku = new Map<string, WooItem[]>();
for (const i of items.filter((x) => x.sku)) bySku.set(i.sku, [...(bySku.get(i.sku) ?? []), i]);
const dupWoo = [...bySku].filter(([, v]) => v.length > 1);
console.log(`  SKU repetidos: ${dupWoo.length}`);
list(dupWoo.map(([k, v]) => `${k}: ${v.map(label).join(' | ')}`));

section('WooCommerce → Odoo');
const missing: string[] = [];
const caseOnly: string[] = [];
const onlyArchived: string[] = [];
for (const i of items.filter((x) => x.sku)) {
  if (active.has(i.sku)) continue;
  const near = activeByNorm.get(norm(i.sku));
  if (near) caseOnly.push(`${i.sku} ≈ Odoo "${near}"  (${label(i)})`);
  else if (archived.has(i.sku)) onlyArchived.push(`${i.sku}  (${label(i)})`);
  else missing.push(`${i.sku}  (${label(i)})`);
}
const ok = items.filter((x) => x.sku && active.has(x.sku)).length;
console.log(`  con producto activo en Odoo: ${ok}/${items.filter((x) => x.sku).length}`);
console.log(`  no existen en Odoo: ${missing.length}`);
list(missing);
if (caseOnly.length) {
  console.log(`  solo difieren en mayúsculas/espacios (la búsqueda es exacta): ${caseOnly.length}`);
  list(caseOnly);
}
if (onlyArchived.length) {
  console.log(`  solo archivados en Odoo: ${onlyArchived.length}`);
  list(onlyArchived);
}
const liveMissing = live.filter((i) => !i.sku || !active.has(i.sku)).length;
console.log(`  publicados que hoy irían a dead: ${liveMissing}/${live.length}`);

section('Odoo');
const dupOdoo = [...active].filter(([, v]) => v.length > 1);
console.log(`  Referencias internas repetidas (activas): ${dupOdoo.length}`);
list(dupOdoo.map(([k, v]) => `${k}: ${v.map((p) => `${p.id} ${p.name}`).join(' | ')}`));
const notSellable = [...active.values()]
  .flat()
  .filter((p) => !p.sale_ok && bySku.has(p.default_code as string));
if (notSellable.length) {
  console.log(`  en WooCommerce pero sin "Puede ser vendido" en Odoo: ${notSellable.length}`);
  list(notSellable.map((p) => `${p.default_code} ${p.name}`));
}
const wooSkus = new Set(bySku.keys());
const odooOnly = [...active.keys()].filter((k) => !wooSkus.has(k));
console.log(`  activos en Odoo sin artículo en WooCommerce: ${odooOnly.length} (informativo)`);

for (const [what, sku] of [
  ['envío', shippingSku],
  ['cargos', feeSku],
] as const) {
  const p = active.get(sku)?.[0];
  console.log(
    `  producto de ${what} (${sku}): ${p ? `sí, id ${p.id} "${p.name}" tipo ${p.type}` : 'NO EXISTE'}`,
  );
}

section('Impuestos de venta en Odoo (D12: sin IVA)');
const used = [...active.values()].flat().filter((p) => wooSkus.has(p.default_code as string));
const taxIds = [...new Set(used.flatMap((p) => p.taxes_id))];
const taxes = taxIds.length
  ? await odoo.call<{ id: number; name: string; amount: number }[]>('account.tax', 'search_read', {
      domain: [['id', 'in', taxIds]],
      fields: ['id', 'name', 'amount'],
    })
  : [];
const taxName = new Map(taxes.map((t) => [t.id, `${t.name} (${t.amount} %)`]));
const byTax = new Map<string, number>();
for (const p of used) {
  const k = p.taxes_id.length
    ? p.taxes_id.map((t) => taxName.get(t) ?? `#${t}`).join(' + ')
    : 'sin impuesto';
  byTax.set(k, (byTax.get(k) ?? 0) + 1);
}
for (const [k, n] of [...byTax].sort((a, b) => b[1] - a[1]))
  console.log(`  ${String(n).padStart(4)}× ${k}`);

section('IVA en WooCommerce frente a Odoo (H17)');
const nonStandard = items.filter((i) => i.taxStatus !== 'taxable' || i.taxClass !== '');
console.log(
  `  clases: ${[...new Set(items.map((i) => `${i.taxStatus}/${i.taxClass || 'estándar'}`))].map((k) => `${k}=${items.filter((i) => `${i.taxStatus}/${i.taxClass || 'estándar'}` === k).length}`).join('  ')}`,
);
const mismatched = nonStandard.filter((i) => {
  const p = active.get(i.sku)?.[0];
  return p && p.taxes_id.length > 0;
});
console.log(
  `  sin IVA estándar en WooCommerce pero con impuesto en Odoo: ${mismatched.length} (Odoo les sumará el impuesto y el total no cuadrará)`,
);
list(mismatched.map((i) => `${i.sku} ${i.taxStatus}/${i.taxClass || 'estándar'} ${label(i)}`));

section(`Pedidos ${after} → ${before}: SKU de las líneas`);
const orders = (await woo.listOrders({
  after: `${after}T00:00:00`,
  before: `${before}T00:00:00`,
})) as {
  id: number;
  status: string;
  line_items: { sku: string; name: string; product_id: number }[];
}[];
const lines = orders.flatMap((o) =>
  o.line_items.map((l) => ({ ...l, order: o.id, status: o.status })),
);
const badLines = lines.filter((l) => !l.sku || !active.has(l.sku));
console.log(`  líneas: ${lines.length} · resolubles en Odoo: ${lines.length - badLines.length}`);
const badOrders = new Set(badLines.map((l) => l.order));
console.log(`  pedidos que irían a dead por SKU: ${badOrders.size}/${orders.length}`);
list(
  badLines.map(
    (l) => `pedido ${l.order} [${l.status}] ${l.product_id} ${l.name} → ${l.sku || 'sin SKU'}`,
  ),
);

section('WooCommerce: ¿/products?sku= encuentra variaciones? (sincronización de stock)');
const sample = items.find((i) => i.parentId && i.sku && bySku.get(i.sku)?.length === 1);
if (!sample) console.log('  no hay variaciones con SKU para probar');
else {
  const found = await woo.findProductBySku(sample.sku);
  const okVar = found?.id === sample.id && found.parentId === sample.parentId;
  console.log(
    `  ${sample.sku} → ${found ? `id ${found.id}, padre ${found.parentId}` : 'no encontrado'} · esperado id ${sample.id}, padre ${sample.parentId}: ${okVar ? 'OK' : 'NO'}`,
  );
}
