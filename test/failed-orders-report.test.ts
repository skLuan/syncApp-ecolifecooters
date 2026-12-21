import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFailedReportArgs } from '../scripts/failed-orders-report.js';
import {
  buildFailedOrdersReport,
  extractViaBillStatus,
  formatFailedOrdersCsv,
  formatFailedOrdersMarkdown,
  formatFailedOrdersText,
  type RawReportOrder,
} from '../src/reports/failed-orders.js';

const sampleOrders: RawReportOrder[] = [
  {
    id: 56823,
    status: 'completed',
    date_created_gmt: '2026-11-02T16:02:36',
    payment_method: 'stripe',
    total: '293.99',
    meta_data: [],
  },
  {
    id: 56824,
    status: 'cancelled',
    date_created_gmt: '2026-11-02T17:47:21',
    payment_method: 'viabill_official',
    total: '2489.00',
    meta_data: [{ key: 'viabill_status', value: 'cancelled' }],
  },
  {
    id: 56825,
    status: 'failed',
    date_created_gmt: '2026-11-10T10:15:00',
    payment_method: 'viabill_official',
    total: '650.00',
    meta_data: [{ key: 'viabill_status', value: 'rejected' }],
  },
  {
    id: 56826,
    status: 'cancelled',
    date_created_gmt: '2026-12-05T11:00:00',
    payment_method: 'viabill_official',
    total: '500.00',
    meta_data: [{ key: 'viabill_status', value: 'pending' }],
  },
  {
    id: 56827,
    status: 'processing',
    date_created_gmt: '2026-12-06T09:00:00',
    payment_method: 'viabill_official',
    total: '400.00',
    meta_data: [{ key: 'viabill_status', value: 'approved' }],
  },
  {
    id: 56828,
    status: 'failed',
    date_created_gmt: '2026-12-08T14:20:00',
    payment_method: 'stripe',
    total: '120.50',
    meta_data: [],
  },
];

describe('ADR-0022: informe de pedidos fallidos y ViaBill', () => {
  it('calcula recuentos, tasas e importes por pasarela, viabill_status y periodo', () => {
    const r = buildFailedOrdersReport(sampleOrders, { from: '2026-11-01', to: '2026-12-21' });

    expect(r.totals).toEqual({
      orders: 6,
      confirmed: 2,
      cancelled: 2,
      failed: 2,
      other: 0,
      problemOrders: 4,
      problemRatePct: 66.67,
      confirmedAmount: 693.99,
      lostAmount: 3759.5,
    });

    expect(r.viaBill.totalOrders).toBe(4);
    expect(r.viaBill.confirmedOrders).toBe(1);
    expect(r.viaBill.problemOrders).toBe(3);
    expect(r.viaBill.problemRatePct).toBe(75);
    expect(r.viaBill.shareOfAllProblemOrdersPct).toBe(75);
    expect(r.viaBill.lostAmount).toBe(3639);
    expect(r.viaBill.byViaBillStatus).toMatchObject({
      cancelled: { count: 1, sharePct: 25, amount: 2489 },
      rejected: { count: 1, sharePct: 25, amount: 650 },
      pending: { count: 1, sharePct: 25, amount: 500 },
      approved: { count: 1, sharePct: 25, amount: 400 },
    });

    expect(r.byMonth.map((m) => m.period)).toEqual(['2026-11', '2026-12']);
    expect(r.byMonth[0]).toMatchObject({
      totalOrders: 3,
      confirmedOrders: 1,
      cancelledOrders: 1,
      failedOrders: 1,
      viaBillTotal: 2,
      viaBillProblem: 2,
    });
  });

  it('maneja pedidos ViaBill sin meta viabill_status y no filtra PII en ningún formato', () => {
    const piiOrder = {
      ...sampleOrders[1],
      meta_data: [],
      billing: {
        first_name: 'Persona Secreta',
        email: 'secreto@ejemplo.com',
        phone: '+34600111222',
        address_1: 'Calle Privada 99',
      },
      customer_note: 'Llamar al móvil privado',
    } as unknown as RawReportOrder;

    expect(extractViaBillStatus(piiOrder)).toBe('sin_meta');

    const report = buildFailedOrdersReport([piiOrder], { from: '2026-11-01', to: '2026-12-01' });
    const outputs = [
      formatFailedOrdersText(report),
      formatFailedOrdersMarkdown(report),
      formatFailedOrdersCsv(report),
      JSON.stringify(report),
    ];

    for (const out of outputs) {
      expect(out).not.toContain('Persona Secreta');
      expect(out).not.toContain('secreto@ejemplo.com');
      expect(out).not.toContain('600111222');
      expect(out).not.toContain('Calle Privada');
      expect(out).not.toContain('móvil privado');
      expect(out).toContain('viabill_official');
      expect(out).toContain('sin_meta');
    }
  });

  it('parsea argumentos CLI posicionales y con flags', () => {
    expect(parseFailedReportArgs(['2026-11-01', '2026-12-01'])).toEqual({
      from: '2026-11-01',
      to: '2026-12-01',
      format: 'text',
      out: undefined,
      input: undefined,
    });
    expect(
      parseFailedReportArgs([
        '--from',
        '2026-11-01',
        '--to',
        '2026-12-21',
        '--format',
        'md',
        '--out',
        'reporte.md',
        '--input',
        'orders.json',
      ]),
    ).toEqual({
      from: '2026-11-01',
      to: '2026-12-21',
      format: 'md',
      out: 'reporte.md',
      input: 'orders.json',
    });
    expect(() => parseFailedReportArgs(['--format', 'xml'])).toThrow(/Formato inválido/);
  });

  it('procesa los 8 fixtures reales anonimizados de EcoLife sin filtrar datos de billing', () => {
    const dir = join(import.meta.dirname, 'fixtures', 'woo');
    const orders = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as RawReportOrder);

    const report = buildFailedOrdersReport(orders, { from: '2026-11-01', to: '2026-12-21' });
    expect(report.totals.orders).toBe(orders.length);
    expect(report.viaBill.totalOrders).toBe(5);
    expect(report.viaBill.problemOrders).toBe(5);
    expect(report.viaBill.problemRatePct).toBe(100);
    expect(report.viaBill.byViaBillStatus).toMatchObject({
      rejected: { count: 3 },
      cancelled: { count: 2 },
    });

    const md = formatFailedOrdersMarkdown(report);
    expect(md).not.toContain('Calle Falsa');
    expect(md).not.toContain('example.com');
    expect(md).toContain('viabill_official');
  });
});
