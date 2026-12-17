/** ADR-0023: método de pago estructurado (preferred_payment_method_line_id) y etiqueta (tag_ids). */
import { describe, expect, it } from 'vitest';
import { PermanentError, RetryableError } from '../src/core/errors.js';
import type { Order } from '../src/core/model.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter, type OdooAdapterOptions } from '../src/targets/odoo/adapter.js';
import { DryRunIdMap, DryRunTarget, DryRunTransport } from '../src/targets/odoo/dry-run.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

const baseOrder = wooOrderToOrder(fixture, { vatMetaKeys: ['_billing_nif'] });

const DEFAULT_METHODS: Record<string, string> = {
  stripe: 'Stripe',
  viabill_official: 'ViaBill',
  'ppcp-gateway': 'PayPal',
  bacs: 'Transferencia bancaria',
};

function setup(extra: Partial<OdooAdapterOptions> = {}) {
  const odoo = new FakeOdoo();
  odoo.paymentMethodLines.push(
    { id: 10, name: 'Stripe', payment_type: 'outbound' },
    { id: 11, name: 'Stripe', payment_type: 'inbound' },
    { id: 12, name: 'ViaBill', payment_type: 'inbound' },
    { id: 13, name: 'PayPal', payment_type: 'inbound' },
    { id: 14, name: 'Transferencia bancaria', payment_type: 'inbound' },
  );
  const adapter = new OdooAdapter(odoo, new MemoryIdMap(), {
    confirmOrders: false,
    shippingProductSku: 'ENVIO',
    feeProductSku: 'CARGO',
    orderRefPrefix: 'WEB-',
    paymentMethods: DEFAULT_METHODS,
    ...extra,
  });
  return { odoo, adapter };
}

function createVals(odoo: FakeOdoo) {
  return (
    (odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create')?.params.vals_list ??
      []) as Record<string, unknown>[]
  )[0];
}

describe('OdooAdapter: ADR-0023 método de pago y etiquetas en el pedido', () => {
  it('asigna método de pago entrante (ignora outbound), etiqueta crm.tag y conserva la nota', async () => {
    const { odoo, adapter } = setup();
    const res = await adapter.upsertOrder(baseOrder);

    expect(res.warnings).toEqual([]);
    expect(odoo.tags).toEqual([{ id: 800, name: 'Stripe' }]);
    const vals = createVals(odoo);
    expect(vals).toMatchObject({
      preferred_payment_method_line_id: 11,
      tag_ids: [[6, 0, [800]]],
    });
    expect(String(vals?.note)).toContain('stripe');
    expect(String(vals?.note)).toContain(baseOrder.payment.transactionId ?? '');
  });

  it('Klarna (stripe_klarna): usa método de pago Stripe y etiqueta "Klarna"', async () => {
    const { odoo, adapter } = setup();
    const klarnaOrder: Order = {
      ...baseOrder,
      payment: { method: 'stripe_klarna', title: 'Klarna', transactionId: 'pi_klarna_1' },
    };

    const res = await adapter.upsertOrder(klarnaOrder);

    expect(res.warnings).toEqual([]);
    expect(odoo.tags).toEqual([{ id: 800, name: 'Klarna' }]);
    expect(createVals(odoo)).toMatchObject({
      preferred_payment_method_line_id: 11,
      tag_ids: [[6, 0, [800]]],
    });
  });

  it('reutiliza etiquetas existentes sin distinguir mayúsculas y cachea método + etiqueta', async () => {
    const { odoo, adapter } = setup();
    odoo.tags.push({ id: 55, name: 'viabill' });
    const viabillOrder: Order = {
      ...baseOrder,
      payment: { method: 'viabill_official', title: '' },
    };

    await adapter.upsertOrder(viabillOrder);
    expect(odoo.tags).toHaveLength(1);
    expect(createVals(odoo)).toMatchObject({
      preferred_payment_method_line_id: 12,
      tag_ids: [[6, 0, [55]]],
    });

    const beforePayCalls = odoo.calls.filter(
      (c) => c.model === 'account.payment.method.line' || c.model === 'crm.tag',
    ).length;
    await adapter.upsertOrder({ ...viabillOrder, externalId: '4522', number: '4522' });
    const afterPayCalls = odoo.calls.filter(
      (c) => c.model === 'account.payment.method.line' || c.model === 'crm.tag',
    ).length;
    expect(afterPayCalls).toBe(beforePayCalls);
  });

  it('pasarela fuera de ODOO_PAYMENT_METHODS: crea el pedido igual con aviso y su etiqueta', async () => {
    const { odoo, adapter } = setup();
    const unknownGateway: Order = {
      ...baseOrder,
      payment: { method: 'redsys', title: 'BBVA Redsys' },
    };

    const res = await adapter.upsertOrder(unknownGateway);

    expect(res.alreadyExisted).toBe(false);
    expect(res.warnings).toEqual([expect.stringContaining('Pasarela "redsys"')]);
    const vals = createVals(odoo);
    expect(vals).not.toHaveProperty('preferred_payment_method_line_id');
    expect(vals?.tag_ids).toEqual([[6, 0, [800]]]);
    expect(odoo.tags).toEqual([{ id: 800, name: 'redsys' }]);
  });

  it('pasarela futura en ODOO_PAYMENT_METHODS (ej. BBVA): usa su nombre también para la etiqueta', async () => {
    const { odoo, adapter } = setup({
      paymentMethods: { ...DEFAULT_METHODS, redsys: 'BBVA' },
    });
    odoo.paymentMethodLines.push({ id: 15, name: 'BBVA', payment_type: 'inbound' });
    const bbvaOrder: Order = {
      ...baseOrder,
      payment: { method: 'redsys', title: 'Tarjeta BBVA' },
    };

    const res = await adapter.upsertOrder(bbvaOrder);

    expect(res.warnings).toEqual([]);
    expect(odoo.tags).toEqual([{ id: 800, name: 'BBVA' }]);
    expect(createVals(odoo)).toMatchObject({
      preferred_payment_method_line_id: 15,
      tag_ids: [[6, 0, [800]]],
    });
  });

  it('método configurado pero inexistente (o solo outbound) en Odoo: avisa y no cachea el fallo', async () => {
    const { odoo, adapter } = setup();
    odoo.paymentMethodLines = [{ id: 10, name: 'Stripe', payment_type: 'outbound' }];

    const first = await adapter.upsertOrder(baseOrder);
    expect(first.alreadyExisted).toBe(false);
    expect(first.warnings).toEqual([expect.stringContaining('Método de pago "Stripe"')]);
    expect(createVals(odoo)).not.toHaveProperty('preferred_payment_method_line_id');

    // Si contabilidad crea el método entrante después, el siguiente pedido ya lo encuentra
    odoo.paymentMethodLines.push({ id: 21, name: 'Stripe', payment_type: 'inbound' });
    const second = await adapter.upsertOrder({ ...baseOrder, externalId: '4522', number: '4522' });
    expect(second.warnings).toEqual([]);
    expect(odoo.orders.get(Number(second.targetId))?.preferred_payment_method_line_id).toBe(21);
  });

  it('un error permanente en método de pago o etiqueta solo avisa: el pedido se crea igual', async () => {
    const { odoo, adapter } = setup();
    odoo.failNext(
      'account.payment.method.line.search_read',
      new PermanentError('Odoo AccessError: sin permiso'),
    );
    odoo.failNext('crm.tag.create', new PermanentError('Odoo AccessError: sin permiso'));

    const res = await adapter.upsertOrder(baseOrder);

    expect(res.alreadyExisted).toBe(false);
    expect(res.warnings).toHaveLength(2);
    expect(res.warnings[0]).toContain('método de pago "Stripe"');
    expect(res.warnings[1]).toContain('etiqueta "Stripe"');
    const vals = createVals(odoo);
    expect(vals).not.toHaveProperty('preferred_payment_method_line_id');
    expect(vals).not.toHaveProperty('tag_ids');
  });

  it('un error temporal (RetryableError) en método o etiqueta se reintenta sin crear el pedido', async () => {
    const { odoo, adapter } = setup();
    odoo.failNext('account.payment.method.line.search_read', new RetryableError('Odoo 502'));

    await expect(adapter.upsertOrder(baseOrder)).rejects.toThrow(RetryableError);
    expect(odoo.methods()).not.toContain('sale.order.create');
  });

  it('sin ODOO_PAYMENT_METHODS configurado no emite aviso de pasarela, pero sí etiqueta el pedido', async () => {
    const { odoo, adapter } = setup({ paymentMethods: {} });
    const res = await adapter.upsertOrder(baseOrder);

    expect(res.warnings).toEqual([]);
    expect(odoo.calls.some((c) => c.model === 'account.payment.method.line')).toBe(false);
    expect(createVals(odoo)).toMatchObject({ tag_ids: [[6, 0, [800]]] });
  });

  it('en dry-run no cachea IDs negativos de crm.tag entre simulaciones', async () => {
    const odoo = new FakeOdoo();
    const transport = new DryRunTransport(odoo);
    const idMap = new DryRunIdMap(new MemoryIdMap());
    const adapter = new OdooAdapter(transport, idMap, {
      confirmOrders: false,
      shippingProductSku: 'ENVIO',
      feeProductSku: 'CARGO',
      orderRefPrefix: 'WEB-',
    });
    const target = new DryRunTarget(adapter, transport, idMap);

    const first = await target.upsertOrder(baseOrder);
    const second = await target.upsertOrder(baseOrder);

    expect(second.targetId).toBe(first.targetId);
    expect(odoo.tags).toEqual([]);
  });
});
