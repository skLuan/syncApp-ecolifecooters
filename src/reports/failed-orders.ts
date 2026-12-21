/**
 * Análisis sin datos personales de pedidos fallidos, cancelados y rechazos de ViaBill (ADR-0022).
 * Nunca lee ni emite nombres, correos, teléfonos, direcciones ni notas de clientes.
 */

export interface RawOrderMeta {
  key: string;
  value: unknown;
}

/** Subconjunto mínimo de pedido de WooCommerce (estrictamente sin campos de PII). */
export interface RawReportOrder {
  id: number;
  status: string;
  date_created_gmt?: string;
  date_created?: string;
  payment_method?: string;
  payment_method_title?: string;
  total?: string | number;
  meta_data?: RawOrderMeta[];
}

export interface GatewaySummary {
  gateway: string;
  totalOrders: number;
  confirmedOrders: number;
  cancelledOrders: number;
  failedOrders: number;
  otherOrders: number;
  nonCompletedRatePct: number;
  confirmedAmount: number;
  lostAmount: number;
}

export interface ViaBillStatusRow {
  viaBillStatus: string;
  orderStatus: string;
  count: number;
  shareOfViaBillPct: number;
  amount: number;
}

export interface PeriodSummary {
  period: string;
  totalOrders: number;
  confirmedOrders: number;
  cancelledOrders: number;
  failedOrders: number;
  viaBillTotal: number;
  viaBillProblem: number;
  problemRatePct: number;
  lostAmount: number;
}

export interface FailedOrdersReport {
  range: { from: string; to: string };
  totals: {
    orders: number;
    confirmed: number;
    cancelled: number;
    failed: number;
    other: number;
    problemOrders: number;
    problemRatePct: number;
    confirmedAmount: number;
    lostAmount: number;
  };
  byGateway: GatewaySummary[];
  viaBill: {
    totalOrders: number;
    confirmedOrders: number;
    problemOrders: number;
    problemRatePct: number;
    shareOfAllProblemOrdersPct: number;
    lostAmount: number;
    byViaBillStatus: Record<string, { count: number; sharePct: number; amount: number }>;
    byStatusMatrix: ViaBillStatusRow[];
  };
  byMonth: PeriodSummary[];
  byWeek: PeriodSummary[];
}

const CONFIRMED_STATUSES = new Set(['processing', 'completed']);
const PROBLEM_STATUSES = new Set(['failed', 'cancelled']);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return round2((part / total) * 100);
}

function toAmount(v: string | number | undefined): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Normaliza la pasarela de pago (vacío → `sin_pasarela`). */
export function normalizeGateway(order: RawReportOrder): string {
  const raw = (order.payment_method ?? '').trim().toLowerCase();
  return raw || 'sin_pasarela';
}

export function isViaBillGateway(gateway: string): boolean {
  return gateway.startsWith('viabill');
}

/** Extrae el metadato `viabill_status` en minúsculas o `sin_meta` si falta. */
export function extractViaBillStatus(order: RawReportOrder): string {
  const found = order.meta_data?.find((m) => m.key === 'viabill_status')?.value;
  if (typeof found !== 'string') return 'sin_meta';
  const clean = found.trim().toLowerCase();
  return clean || 'sin_meta';
}

function parseOrderDate(order: RawReportOrder): Date | null {
  const raw = (order.date_created_gmt || order.date_created || '').trim();
  if (!raw) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toMonthKey(d: Date | null): string {
  if (!d) return 'sin_fecha';
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Semana ISO UTC (`YYYY-Www`). */
export function toIsoWeekKey(d: Date | null): string {
  if (!d) return 'sin_fecha';
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function accumulatePeriod(
  map: Map<string, PeriodSummary>,
  key: string,
  order: RawReportOrder,
): void {
  let row = map.get(key);
  if (!row) {
    row = {
      period: key,
      totalOrders: 0,
      confirmedOrders: 0,
      cancelledOrders: 0,
      failedOrders: 0,
      viaBillTotal: 0,
      viaBillProblem: 0,
      problemRatePct: 0,
      lostAmount: 0,
    };
    map.set(key, row);
  }
  const amount = toAmount(order.total);
  const gw = normalizeGateway(order);
  const viaBill = isViaBillGateway(gw);

  row.totalOrders += 1;
  if (viaBill) row.viaBillTotal += 1;

  if (CONFIRMED_STATUSES.has(order.status)) {
    row.confirmedOrders += 1;
  } else if (order.status === 'cancelled') {
    row.cancelledOrders += 1;
    row.lostAmount = round2(row.lostAmount + amount);
    if (viaBill) row.viaBillProblem += 1;
  } else if (order.status === 'failed') {
    row.failedOrders += 1;
    row.lostAmount = round2(row.lostAmount + amount);
    if (viaBill) row.viaBillProblem += 1;
  }
}

function finalizePeriods(map: Map<string, PeriodSummary>): PeriodSummary[] {
  return [...map.values()]
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((p) => ({
      ...p,
      problemRatePct: pct(p.cancelledOrders + p.failedOrders, p.totalOrders),
    }));
}

export function buildFailedOrdersReport(
  orders: RawReportOrder[],
  range: { from: string; to: string },
): FailedOrdersReport {
  let confirmed = 0;
  let cancelled = 0;
  let failed = 0;
  let other = 0;
  let confirmedAmount = 0;
  let lostAmount = 0;

  const gatewayMap = new Map<string, GatewaySummary>();
  const viaBillByStatus = new Map<string, { count: number; amount: number }>();
  const viaBillMatrix = new Map<string, ViaBillStatusRow>();
  const monthMap = new Map<string, PeriodSummary>();
  const weekMap = new Map<string, PeriodSummary>();

  let viaBillTotal = 0;
  let viaBillConfirmed = 0;
  let viaBillProblem = 0;
  let viaBillLostAmount = 0;

  for (const order of orders) {
    const status = (order.status || 'unknown').trim().toLowerCase();
    const normalizedOrder: RawReportOrder = { ...order, status };
    const gw = normalizeGateway(normalizedOrder);
    const amount = toAmount(normalizedOrder.total);
    const date = parseOrderDate(normalizedOrder);

    let g = gatewayMap.get(gw);
    if (!g) {
      g = {
        gateway: gw,
        totalOrders: 0,
        confirmedOrders: 0,
        cancelledOrders: 0,
        failedOrders: 0,
        otherOrders: 0,
        nonCompletedRatePct: 0,
        confirmedAmount: 0,
        lostAmount: 0,
      };
      gatewayMap.set(gw, g);
    }

    g.totalOrders += 1;
    if (CONFIRMED_STATUSES.has(status)) {
      confirmed += 1;
      confirmedAmount = round2(confirmedAmount + amount);
      g.confirmedOrders += 1;
      g.confirmedAmount = round2(g.confirmedAmount + amount);
    } else if (status === 'cancelled') {
      cancelled += 1;
      lostAmount = round2(lostAmount + amount);
      g.cancelledOrders += 1;
      g.lostAmount = round2(g.lostAmount + amount);
    } else if (status === 'failed') {
      failed += 1;
      lostAmount = round2(lostAmount + amount);
      g.failedOrders += 1;
      g.lostAmount = round2(g.lostAmount + amount);
    } else {
      other += 1;
      g.otherOrders += 1;
    }

    if (isViaBillGateway(gw)) {
      viaBillTotal += 1;
      if (CONFIRMED_STATUSES.has(status)) viaBillConfirmed += 1;
      if (PROBLEM_STATUSES.has(status)) {
        viaBillProblem += 1;
        viaBillLostAmount = round2(viaBillLostAmount + amount);
      }

      const vbStatus = extractViaBillStatus(normalizedOrder);
      const prev = viaBillByStatus.get(vbStatus) ?? { count: 0, amount: 0 };
      viaBillByStatus.set(vbStatus, {
        count: prev.count + 1,
        amount: round2(prev.amount + amount),
      });

      const matrixKey = `${status}::${vbStatus}`;
      const existing = viaBillMatrix.get(matrixKey);
      if (existing) {
        existing.count += 1;
        existing.amount = round2(existing.amount + amount);
      } else {
        viaBillMatrix.set(matrixKey, {
          viaBillStatus: vbStatus,
          orderStatus: status,
          count: 1,
          shareOfViaBillPct: 0,
          amount: round2(amount),
        });
      }
    }

    accumulatePeriod(monthMap, toMonthKey(date), normalizedOrder);
    accumulatePeriod(weekMap, toIsoWeekKey(date), normalizedOrder);
  }

  const problemOrders = cancelled + failed;
  const byGateway = [...gatewayMap.values()]
    .map((g) => ({
      ...g,
      nonCompletedRatePct: pct(g.cancelledOrders + g.failedOrders, g.totalOrders),
    }))
    .sort(
      (a, b) =>
        b.cancelledOrders + b.failedOrders - (a.cancelledOrders + a.failedOrders) ||
        b.totalOrders - a.totalOrders,
    );

  const byViaBillStatus: Record<string, { count: number; sharePct: number; amount: number }> = {};
  for (const [k, v] of [...viaBillByStatus.entries()].sort((a, b) => b[1].count - a[1].count)) {
    byViaBillStatus[k] = {
      count: v.count,
      sharePct: pct(v.count, viaBillTotal),
      amount: v.amount,
    };
  }

  const byStatusMatrix = [...viaBillMatrix.values()]
    .map((row) => ({ ...row, shareOfViaBillPct: pct(row.count, viaBillTotal) }))
    .sort((a, b) => b.count - a.count || a.orderStatus.localeCompare(b.orderStatus));

  return {
    range,
    totals: {
      orders: orders.length,
      confirmed,
      cancelled,
      failed,
      other,
      problemOrders,
      problemRatePct: pct(problemOrders, orders.length),
      confirmedAmount,
      lostAmount,
    },
    byGateway,
    viaBill: {
      totalOrders: viaBillTotal,
      confirmedOrders: viaBillConfirmed,
      problemOrders: viaBillProblem,
      problemRatePct: pct(viaBillProblem, viaBillTotal),
      shareOfAllProblemOrdersPct: pct(viaBillProblem, problemOrders),
      lostAmount: viaBillLostAmount,
      byViaBillStatus,
      byStatusMatrix,
    },
    byMonth: finalizePeriods(monthMap),
    byWeek: finalizePeriods(weekMap),
  };
}

function eur(n: number): string {
  return `${n.toFixed(2)} EUR`;
}

export function formatFailedOrdersText(r: FailedOrdersReport): string {
  const lines: string[] = [];
  lines.push(`Informe de pedidos fallidos y ViaBill (ADR-0022) · SIN datos personales`);
  lines.push(`Rango (UTC): ${r.range.from} → ${r.range.to}`);
  lines.push('');
  lines.push('Resumen global');
  lines.push(
    `  Total pedidos: ${r.totals.orders} · Confirmados: ${r.totals.confirmed} (${eur(r.totals.confirmedAmount)})`,
  );
  lines.push(
    `  Cancelados: ${r.totals.cancelled} · Fallidos: ${r.totals.failed} · Otros (pending/on-hold): ${r.totals.other}`,
  );
  lines.push(
    `  Tasa de fallo/cancelación: ${r.totals.problemRatePct}% (${r.totals.problemOrders}/${r.totals.orders}) · Importe no cobrado: ${eur(r.totals.lostAmount)}`,
  );

  lines.push('\nPor pasarela');
  for (const g of r.byGateway) {
    lines.push(
      `  ${g.gateway.padEnd(18)} total=${String(g.totalOrders).padStart(3)}  ok=${String(g.confirmedOrders).padStart(3)}  cancel=${String(g.cancelledOrders).padStart(3)}  failed=${String(g.failedOrders).padStart(3)}  tasa_fallo=${g.nonCompletedRatePct.toFixed(1)}%  no_cobrado=${eur(g.lostAmount)}`,
    );
  }

  lines.push('\nViaBill (viabill_status)');
  lines.push(
    `  Pedidos ViaBill: ${r.viaBill.totalOrders} · Confirmados: ${r.viaBill.confirmedOrders} · Cancelados/Fallidos: ${r.viaBill.problemOrders} (${r.viaBill.problemRatePct}%)`,
  );
  lines.push(
    `  Peso de ViaBill sobre todos los fallidos/cancelados: ${r.viaBill.shareOfAllProblemOrdersPct}% · Importe no cobrado ViaBill: ${eur(r.viaBill.lostAmount)}`,
  );
  for (const row of r.viaBill.byStatusMatrix) {
    lines.push(
      `  ${row.orderStatus.padEnd(11)} → viabill_status=${row.viaBillStatus.padEnd(12)} ${String(row.count).padStart(3)} (${row.shareOfViaBillPct.toFixed(1)}%)  ${eur(row.amount)}`,
    );
  }

  lines.push('\nEvolución mensual (UTC)');
  for (const m of r.byMonth) {
    lines.push(
      `  ${m.period}  total=${String(m.totalOrders).padStart(3)}  ok=${String(m.confirmedOrders).padStart(3)}  cancel=${String(m.cancelledOrders).padStart(3)}  failed=${String(m.failedOrders).padStart(3)}  viabill_fallo=${m.viaBillProblem}/${m.viaBillTotal}  tasa=${m.problemRatePct.toFixed(1)}%  no_cobrado=${eur(m.lostAmount)}`,
    );
  }

  return lines.join('\n');
}

export function formatFailedOrdersMarkdown(r: FailedOrdersReport): string {
  const lines: string[] = [];
  lines.push('# Informe de Pedidos Fallidos y Rechazos de ViaBill (ADR-0022)');
  lines.push('');
  lines.push(`- **Periodo (UTC):** \`${r.range.from}\` → \`${r.range.to}\``);
  lines.push('- **Privacidad:** solo lectura, sin datos personales (RGPD).');
  lines.push('');
  lines.push('## 1. Resumen global');
  lines.push('');
  lines.push('| Métrica | Valor |');
  lines.push('| --- | ---: |');
  lines.push(`| Total pedidos | ${r.totals.orders} |`);
  lines.push(
    `| Confirmados (\`processing\` + \`completed\`) | ${r.totals.confirmed} (${eur(r.totals.confirmedAmount)}) |`,
  );
  lines.push(`| Cancelados (\`cancelled\`) | ${r.totals.cancelled} |`);
  lines.push(`| Fallidos (\`failed\`) | ${r.totals.failed} |`);
  lines.push(`| Otros (\`pending\` / \`on-hold\` / etc.) | ${r.totals.other} |`);
  lines.push(
    `| **Tasa global de fallo/cancelación** | **${r.totals.problemRatePct}%** (${r.totals.problemOrders}/${r.totals.orders}) |`,
  );
  lines.push(
    `| **Importe no cobrado (fallidos + cancelados)** | **${eur(r.totals.lostAmount)}** |`,
  );

  lines.push('');
  lines.push('## 2. Desglose por pasarela');
  lines.push('');
  lines.push(
    '| Pasarela | Total | Confirmados | Cancelados | Fallidos | Otros | Tasa fallo | Importe no cobrado |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const g of r.byGateway) {
    lines.push(
      `| \`${g.gateway}\` | ${g.totalOrders} | ${g.confirmedOrders} | ${g.cancelledOrders} | ${g.failedOrders} | ${g.otherOrders} | ${g.nonCompletedRatePct}% | ${eur(g.lostAmount)} |`,
    );
  }

  lines.push('');
  lines.push('## 3. Detalle de ViaBill (`viabill_status`)');
  lines.push('');
  lines.push(
    `- **Pedidos ViaBill:** ${r.viaBill.totalOrders} (${r.viaBill.confirmedOrders} confirmados · **${r.viaBill.problemOrders} cancelados/fallidos**, tasa **${r.viaBill.problemRatePct}%**).`,
  );
  lines.push(
    `- **Peso sobre el total de cancelados/fallidos:** **${r.viaBill.shareOfAllProblemOrdersPct}%** (${eur(r.viaBill.lostAmount)} no cobrados).`,
  );
  lines.push('');
  lines.push('| Estado WooCommerce | `viabill_status` | Pedidos | % sobre ViaBill | Importe |');
  lines.push('| --- | --- | ---: | ---: | ---: |');
  for (const row of r.viaBill.byStatusMatrix) {
    lines.push(
      `| \`${row.orderStatus}\` | \`${row.viaBillStatus}\` | ${row.count} | ${row.shareOfViaBillPct}% | ${eur(row.amount)} |`,
    );
  }

  lines.push('');
  lines.push('## 4. Evolución por mes (UTC)');
  lines.push('');
  lines.push(
    '| Mes | Total | Confirmados | Cancelados | Fallidos | ViaBill fallo/total | Tasa fallo | Importe no cobrado |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const m of r.byMonth) {
    lines.push(
      `| \`${m.period}\` | ${m.totalOrders} | ${m.confirmedOrders} | ${m.cancelledOrders} | ${m.failedOrders} | ${m.viaBillProblem}/${m.viaBillTotal} | ${m.problemRatePct}% | ${eur(m.lostAmount)} |`,
    );
  }

  lines.push('');
  lines.push('## 5. Evolución semanal ISO (UTC)');
  lines.push('');
  lines.push(
    '| Semana | Total | Confirmados | Cancelados | Fallidos | ViaBill fallo/total | Tasa fallo | Importe no cobrado |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const w of r.byWeek) {
    lines.push(
      `| \`${w.period}\` | ${w.totalOrders} | ${w.confirmedOrders} | ${w.cancelledOrders} | ${w.failedOrders} | ${w.viaBillProblem}/${w.viaBillTotal} | ${w.problemRatePct}% | ${eur(w.lostAmount)} |`,
    );
  }

  return lines.join('\n');
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatFailedOrdersCsv(r: FailedOrdersReport): string {
  const rows: string[] = [
    'seccion,clave,subclave,total,confirmados,cancelados,fallidos,tasa_fallo_pct,importe_no_cobrado_eur',
  ];
  for (const g of r.byGateway) {
    rows.push(
      [
        'pasarela',
        g.gateway,
        '',
        g.totalOrders,
        g.confirmedOrders,
        g.cancelledOrders,
        g.failedOrders,
        g.nonCompletedRatePct,
        g.lostAmount.toFixed(2),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  for (const v of r.viaBill.byStatusMatrix) {
    rows.push(
      [
        'viabill',
        v.viaBillStatus,
        v.orderStatus,
        v.count,
        '',
        '',
        '',
        v.shareOfViaBillPct,
        v.amount.toFixed(2),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  for (const m of r.byMonth) {
    rows.push(
      [
        'mes',
        m.period,
        '',
        m.totalOrders,
        m.confirmedOrders,
        m.cancelledOrders,
        m.failedOrders,
        m.problemRatePct,
        m.lostAmount.toFixed(2),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return rows.join('\n');
}
