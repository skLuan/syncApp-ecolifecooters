import { describe, expect, it } from 'vitest';
import { PermanentError, RetryableError } from '../src/core/errors.js';
import type { Order } from '../src/core/model.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter, type OdooAdapterOptions } from '../src/targets/odoo/adapter.js';
import { FakeOdoo, ODOO_NOW } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

const opts: OdooAdapterOptions = {
  confirmOrders: true,
  shippingProductSku: 'ENVIO',
  feeProductSku: 'CARGO',
  orderRefPrefix: 'WEB-',
};
const order = wooOrderToOrder(fixture, { vatMetaKeys: ['_billing_nif'] });
const cancelled: Order = { ...order, status: 'cancelled', state: 'cancelled' };
/** Fecha de compra de WooCommerce en formato Odoo. */
const PURCHASE_DATE = '2026-11-27 10:15:00';

function setup(o: Partial<OdooAdapterOptions> = {}) {
  const odoo = new FakeOdoo();
  const idMap = new MemoryIdMap();
  const adapter = new OdooAdapter(odoo, idMap, { ...opts, ...o });
  return { odoo, idMap, adapter };
}

describe('OdooAdapter.upsertOrder: creación', () => {
  it('crea cliente, dirección de envío y pedido con líneas sin IVA y envío', async () => {
    const { odoo, idMap, adapter } = setup({ confirmOrders: false });
    const res = await adapter.upsertOrder(order);

    expect(res).toEqual({ targetId: '501', alreadyExisted: false, warnings: [] });
    const create = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = ((create?.params.vals_list ?? []) as Record<string, unknown>[])[0];
    expect(vals).toMatchObject({ client_order_ref: 'WEB-4521', date_order: PURCHASE_DATE });
    const lines = vals?.order_line as [0, 0, Record<string, unknown>][];
    expect(lines.map((l) => l[2].product_id)).toEqual([11, 12, 99]);
    expect(lines[0]?.[2].price_unit).toBe(49.51);
    expect(String(vals?.note)).toContain('stripe');
    expect(await idMap.get('order', 'woocommerce', '4521', 'odoo')).toEqual({ targetId: '501' });
    expect(odoo.orders.get(501)?.state).toBe('draft');
  });

  it('A1: confirma el pedido y restaura date_order con la fecha de compra', async () => {
    const { odoo, adapter } = setup();
    const res = await adapter.upsertOrder(order);

    expect(odoo.calls.find((c) => c.method === 'action_confirm')?.ids).toEqual([501]);
    expect(odoo.orders.get(501)).toMatchObject({ state: 'sale', date_order: PURCHASE_DATE });
    expect(odoo.orders.get(501)?.date_order).not.toBe(ODOO_NOW);
    expect(res).toMatchObject({ alreadyExisted: false, stateChanged: 'confirmed' });
  });

  it('A2: crea el pedido cancelado sin confirmarlo nunca', async () => {
    const { odoo, adapter } = setup();
    const res = await adapter.upsertOrder(cancelled);

    expect(odoo.methods()).not.toContain('sale.order.action_confirm');
    expect(odoo.orders.get(501)?.state).toBe('cancel');
    expect(res).toMatchObject({ alreadyExisted: false, stateChanged: 'cancelled', warnings: [] });
  });

  it('A8: guarda el mapeo antes de confirmar, aunque la confirmación falle', async () => {
    const { odoo, idMap, adapter } = setup();
    odoo.failNext('sale.order.action_confirm', new RetryableError('Odoo 502'));

    await expect(adapter.upsertOrder(order)).rejects.toThrow(RetryableError);
    expect(await idMap.get('order', 'woocommerce', '4521', 'odoo')).toEqual({ targetId: '501' });
  });

  it('no crea nada si falta un SKU en Odoo', async () => {
    const { odoo, adapter } = setup();
    odoo.products.delete('CASCO-INTEGRA-NEG');
    await expect(adapter.upsertOrder(order)).rejects.toThrow(PermanentError);
    expect(odoo.calls.some((c) => c.method === 'create')).toBe(false);
  });

  it('avisa si el total de Odoo no coincide con lo cobrado', async () => {
    const { odoo, adapter } = setup();
    odoo.amountTotal = 120.7;
    const res = await adapter.upsertOrder(order);
    expect(res.warnings[0]).toMatch(/Total distinto/);
  });

  it('A12: cantidad 7 por 100,00 € → avisa de la diferencia de redondeo', async () => {
    const { odoo, adapter } = setup();
    const line = { ...(order.lines[0] as Order['lines'][number]), quantity: 7, totalExclTax: 100 };
    const odd: Order = { ...order, lines: [line], shipping: [], total: 121 };
    // Si Odoo guarda price_unit con 2 decimales: 14,29 × 7 = 100,03 + 21 % = 121,04
    odoo.amountTotal = 121.04;

    const res = await adapter.upsertOrder(odd);
    const create = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = ((create?.params.vals_list ?? []) as Record<string, unknown>[])[0];
    const l = ((vals?.order_line ?? []) as [0, 0, Record<string, unknown>][])[0]?.[2];
    expect(l?.price_unit).toBeCloseTo(14.2857, 4);
    expect(res.warnings[0]).toMatch(/Total distinto/);
  });

  it('A13: un pedido cancelado que cuadra no genera aviso de total', async () => {
    const { adapter } = setup();
    expect((await adapter.upsertOrder(cancelled)).warnings).toEqual([]);
  });
});

describe('OdooAdapter.upsertOrder: pedido que ya existe', () => {
  it('A3: existe en borrador (caída entre crear y confirmar) → lo confirma', async () => {
    const { odoo, idMap, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'draft' });
    await idMap.set('order', 'woocommerce', '4521', 'odoo', { targetId: '500' });

    const res = await adapter.upsertOrder(order);
    expect(res).toMatchObject({ targetId: '500', alreadyExisted: true, stateChanged: 'confirmed' });
    expect(odoo.orders.get(500)).toMatchObject({ state: 'sale', date_order: PURCHASE_DATE });
    expect(odoo.methods()).not.toContain('sale.order.create');
  });

  it('A3 bis: existe en Odoo pero no en id_map → recupera el mapeo y lo confirma', async () => {
    const { odoo, idMap, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'draft' });

    const res = await adapter.upsertOrder(order);
    expect(res).toMatchObject({ targetId: '500', alreadyExisted: true });
    expect(await idMap.get('order', 'woocommerce', '4521', 'odoo')).toEqual({ targetId: '500' });
    expect(odoo.orders.get(500)?.state).toBe('sale');
  });

  it('A4: confirmado en Odoo y cancelado en WooCommerce → cancela sin pasar por el asistente', async () => {
    const { odoo, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'sale' });

    const res = await adapter.upsertOrder(cancelled);
    const cancel = odoo.calls.find((c) => c.method === 'action_cancel');
    expect(cancel?.ids).toEqual([500]);
    expect(cancel?.params.context).toMatchObject({ disable_cancel_warning: true });
    expect(odoo.orders.get(500)?.state).toBe('cancel');
    expect(res).toMatchObject({ alreadyExisted: true, stateChanged: 'cancelled' });
  });

  it('A5: si Odoo no llega a cancelar (devuelve el asistente), falla en vez de dar éxito', async () => {
    const { odoo, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'sale' });
    // Odoo que ignora el contexto: devuelve el asistente y el pedido sigue confirmado.
    const realCall = odoo.call.bind(odoo);
    odoo.call = (async (model, method, params = {}, ids) =>
      method === 'action_cancel'
        ? { type: 'ir.actions.act_window', res_model: 'sale.order.cancel' }
        : realCall(model, method, params, ids)) as typeof odoo.call;

    await expect(adapter.upsertOrder(cancelled)).rejects.toThrow(/no canceló/);
    expect(odoo.orders.get(500)?.state).toBe('sale');
  });

  it('A6: cancelado en Odoo y llega "confirmed" (job viejo) → no lo reabre y avisa', async () => {
    const { odoo, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'cancel' });

    const res = await adapter.upsertOrder(order);
    expect(
      odoo.methods().filter((m) => !m.endsWith('.read') && !m.endsWith('search_read')),
    ).toEqual([]);
    expect(odoo.orders.get(500)?.state).toBe('cancel');
    expect(res.warnings[0]).toMatch(/cancelado en Odoo/);
    expect(res.stateChanged).toBeUndefined();
  });

  it('A7: ya está en el estado pedido → no escribe nada', async () => {
    for (const [state, o] of [
      ['sale', order],
      ['cancel', cancelled],
    ] as const) {
      const { odoo, adapter } = setup();
      odoo.seedOrder({ id: 500, ref: 'WEB-4521', state });
      const res = await adapter.upsertOrder(o);
      expect(res).toEqual({ targetId: '500', alreadyExisted: true, warnings: [] });
      expect(odoo.methods().every((m) => m.endsWith('read'))).toBe(true);
    }
  });

  it('A9: pedido bloqueado o facturado → error permanente al cancelar', async () => {
    const { odoo, adapter } = setup();
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'sale', locked: true });
    await expect(adapter.upsertOrder(cancelled)).rejects.toThrow(PermanentError);
  });

  it('con ODOO_CONFIRM_ORDERS=false deja el pedido en borrador', async () => {
    const { odoo, adapter } = setup({ confirmOrders: false });
    odoo.seedOrder({ id: 500, ref: 'WEB-4521', state: 'draft' });
    await adapter.upsertOrder(order);
    expect(odoo.orders.get(500)?.state).toBe('draft');
  });
});

describe('OdooAdapter: clientes', () => {
  it('A10: el mismo email en varios pedidos crea un solo cliente', async () => {
    const { odoo, adapter } = setup();
    for (const n of ['57326', '57327', '57328', '57329']) {
      await adapter.upsertOrder({ ...cancelled, externalId: n, number: n });
    }
    const billing = odoo.partners.filter((p) => !p.parent_id);
    expect(billing).toHaveLength(1);
    expect(odoo.orders.size).toBe(4);
  });

  it('A10 bis: reutiliza un cliente que ya existía en Odoo con el email en otro formato', async () => {
    const { odoo, adapter } = setup();
    odoo.partners.push({ id: 150, email: 'LAURA.GARCIA@example.com' });
    await adapter.upsertOrder(order);
    const create = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = ((create?.params.vals_list ?? []) as Record<string, unknown>[])[0];
    expect(vals?.partner_id).toBe(150);
  });

  it('A11: reutiliza la dirección de envío existente', async () => {
    const { odoo, adapter } = setup();
    await adapter.upsertOrder(order);
    await adapter.upsertOrder({ ...order, externalId: '4522', number: '4522' });
    expect(odoo.partners.filter((p) => p.type === 'delivery')).toHaveLength(1);
  });

  it('A11 bis: sin país en Odoo, la dirección se crea con country_id false', async () => {
    const { odoo, adapter } = setup();
    const realCall = odoo.call.bind(odoo);
    odoo.call = (async (model, method, params = {}, ids) =>
      model === 'res.country' ? [] : realCall(model, method, params, ids)) as typeof odoo.call;
    await adapter.upsertOrder(order);
    const partner = odoo.calls.find((c) => c.model === 'res.partner' && c.method === 'create');
    const vals = ((partner?.params.vals_list ?? []) as Record<string, unknown>[])[0];
    expect(vals?.country_id).toBe(false);
  });

  it('añade la línea de cargo (fee) con el producto CARGO', async () => {
    const { odoo, adapter } = setup();
    await adapter.upsertOrder({
      ...order,
      fees: [{ name: 'Recargo financiación', totalExclTax: 10, totalTax: 2.1 }],
    });
    const create = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = ((create?.params.vals_list ?? []) as Record<string, unknown>[])[0];
    const lines = vals?.order_line as [0, 0, Record<string, unknown>][];
    expect(lines.at(-1)?.[2]).toMatchObject({ product_id: 98, price_unit: 10 });
  });
});
