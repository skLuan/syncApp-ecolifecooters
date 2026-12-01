/**
 * Informe SIN datos personales de los pedidos de WooCommerce en un rango de fechas (UTC).
 * Solo lectura (GET). Sirve para elegir fixtures, dimensionar cargas y revisar los datos
 * antes de sincronizar (SKU, impuestos, estados de ViaBill, cuadre de totales).
 *
 *   npx tsx scripts/woo-orders-report.ts 2026-11-01 2026-12-01
 *
 * Nunca imprime nombres, emails, teléfonos, direcciones ni valores de metas personales:
 * solo ids, estados, pasarelas, productos, importes y claves de meta_data.
 */
import { WOO_STATUS_TO_STATE } from '../src/sources/woo/mapper.js';
import { wooClientFromEnv } from './lib/env.js';

interface Meta {
  key: string;
  value: unknown;
}
interface RawLine {
  product_id: number;
  variation_id: number;
  name: string;
  sku: string;
  quantity: number;
  total: string;
  total_tax: string;
  meta_data?: Meta[];
}
interface RawOrder {
  id: number;
  status: string;
  payment_method: string;
  total: string;
  total_tax: string;
  prices_include_tax: boolean;
  customer_id: number;
  billing: { company: string; country: string };
  line_items: RawLine[];
  shipping_lines: { method_id: string; total: string; total_tax: string }[];
  fee_lines: { total: string; total_tax: string }[];
  tax_lines: unknown[];
  meta_data: Meta[];
  wpo_wcpdf_invoice_number?: string;
}

const [after = '2026-11-01', before = '2026-12-01'] = process.argv.slice(2);
const orders = (await wooClientFromEnv().listOrders({
  after: `${after}T00:00:00`,
  before: `${before}T00:00:00`,
})) as RawOrder[];

const num = (v: unknown) => Number(v) || 0;
const meta = (o: { meta_data?: Meta[] }, key: string) =>
  o.meta_data?.find((m) => m.key === key)?.value;
function tally(xs: unknown[]): string {
  const m = new Map<string, number>();
  for (const x of xs) m.set(String(x), (m.get(String(x)) ?? 0) + 1);
  return [...m]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}=${v}`)
    .join('  ');
}
const section = (t: string) => console.log(`\n${t}`);

console.log(`Pedidos ${after} → ${before} (UTC): ${orders.length}`);

section('Estado × pasarela');
for (const status of [...new Set(orders.map((o) => o.status))]) {
  const sync = WOO_STATUS_TO_STATE[status]
    ? `→ ${WOO_STATUS_TO_STATE[status]}`
    : '→ no se sincroniza';
  const methods = tally(orders.filter((o) => o.status === status).map((o) => o.payment_method));
  console.log(`  ${status.padEnd(11)} ${sync.padEnd(19)} ${methods}`);
}

section('ViaBill: estado del pedido → viabill_status');
console.log(
  `  ${tally(
    orders
      .filter((o) => o.payment_method.startsWith('viabill'))
      .map((o) => `${o.status}→${meta(o, 'viabill_status') ?? '?'}`),
  )}`,
);

const lines = orders.flatMap((o) => o.line_items);
section('SKU');
console.log(
  `  líneas: ${lines.length} · sin SKU: ${lines.filter((l) => !l.sku).length} · pedidos con alguna línea sin SKU: ${orders.filter((o) => o.line_items.some((l) => !l.sku)).length}/${orders.length}`,
);
const noSku = new Map<string, number>();
for (const l of lines.filter((x) => !x.sku)) {
  const k = `${l.product_id}/${l.variation_id} ${l.name}`;
  noSku.set(k, (noSku.get(k) ?? 0) + 1);
}
for (const [k, n] of [...noSku].sort((a, b) => b[1] - a[1]))
  console.log(`  ${String(n).padStart(3)}× ${k}`);

section('Impuestos y totales');
console.log(`  prices_include_tax: ${tally(orders.map((o) => o.prices_include_tax))}`);
console.log(`  pedidos con total_tax > 0: ${orders.filter((o) => num(o.total_tax) > 0).length}`);
console.log(`  pedidos con tax_lines: ${orders.filter((o) => o.tax_lines.length).length}`);
const unbalanced = orders.filter((o) => {
  const sum = [...o.line_items, ...o.shipping_lines, ...o.fee_lines].reduce(
    (s, l) => s + num(l.total) + num(l.total_tax),
    0,
  );
  return Math.abs(sum - num(o.total)) > 0.01;
});
console.log(
  `  Σ líneas + envío + cargos = total: ${orders.length - unbalanced.length}/${orders.length}${unbalanced.length ? ` (no cuadran: ${unbalanced.map((o) => o.id).join(', ')})` : ''}`,
);
console.log(`  líneas a 0 € (regalos): ${lines.filter((l) => num(l.total) === 0).length}`);
console.log(`  cantidad > 1: ${lines.filter((l) => l.quantity > 1).length} línea(s)`);

section('Clientes y documentos');
console.log(`  invitados: ${orders.filter((o) => !o.customer_id).length}/${orders.length}`);
console.log(`  con empresa: ${orders.filter((o) => o.billing.company).length}`);
console.log(
  `  con NIF en alguna meta: ${orders.filter((o) => o.meta_data.some((m) => /(^|_)(nif|cif|dni|vat)$/i.test(m.key) && m.value)).length}`,
);
console.log(`  países: ${tally(orders.map((o) => o.billing.country))}`);
console.log(
  `  con nº de factura del plugin PDF: ${tally(orders.map((o) => `${o.status}:${o.wpo_wcpdf_invoice_number ? 'sí' : 'no'}`))}`,
);
console.log(`  envío: ${tally(orders.flatMap((o) => o.shipping_lines.map((s) => s.method_id)))}`);
console.log(
  `  líneas con instalación en taller: ${lines.filter((l) => meta(l, '_ecolife_requires_install') === 'yes').length}`,
);

section('Claves de meta_data del pedido (nº de pedidos)');
console.log(`  ${tally(orders.flatMap((o) => o.meta_data.map((m) => m.key)))}`);
