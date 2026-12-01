import { describe, expect, it } from 'vitest';
import { PermanentError } from '../src/core/errors.js';
import { assertOrderSyncable } from '../src/core/validate.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };

const opts = { vatMetaKeys: ['_billing_nif'] };

describe('WooCommerce → modelo común', () => {
  const order = wooOrderToOrder(fixture, opts);

  it('mapea cabecera, pago y totales', () => {
    expect(order.externalId).toBe('4521');
    expect(order.status).toBe('processing');
    expect(order.total).toBe(120.8);
    expect(order.payment).toEqual({
      method: 'stripe',
      title: 'Tarjeta de crédito/débito',
      transactionId: 'pi_3QabcXYZ',
    });
    expect(order.createdAt).toBe('2026-11-27T10:15:00Z');
    expect(order.coupons).toEqual(['blackfriday10']);
  });

  it('normaliza el cliente: email en minúsculas, NIF y dirección de envío distinta', () => {
    expect(order.customer.email).toBe('laura.garcia@example.com');
    expect(order.customer.name).toBe('Laura García');
    expect(order.customer.vat).toBe('12345678Z');
    expect(order.customer.shipping?.city).toBe('Getafe');
  });

  it('usa el total de línea con descuento aplicado y sin IVA', () => {
    expect(order.lines).toHaveLength(2);
    expect(order.lines[0]).toMatchObject({
      sku: 'VIN-M41-CLAW-ROJO-COMP',
      quantity: 1,
      totalExclTax: 49.51,
    });
    expect(order.shipping).toEqual([
      { name: 'Envío estándar', totalExclTax: 4.95, totalTax: 1.04 },
    ]);
  });

  it('omite la dirección de envío si es igual a la de facturación', () => {
    const same = { ...fixture, shipping: { ...fixture.billing } };
    expect(wooOrderToOrder(same, opts).customer.shipping).toBeUndefined();
  });

  it('falla de forma permanente sin email o con productos sin SKU', () => {
    const noEmail = { ...fixture, billing: { ...fixture.billing, email: '' } };
    expect(() => wooOrderToOrder(noEmail, opts)).toThrow(PermanentError);

    const noSku = {
      ...fixture,
      line_items: [{ ...fixture.line_items[0], sku: '' }],
    };
    expect(() => assertOrderSyncable(wooOrderToOrder(noSku, opts))).toThrow(/sin SKU/);
  });

  it('M1: traduce los estados de WooCommerce al estado común', () => {
    const state = (status: string) => wooOrderToOrder({ ...fixture, status }, opts).state;
    expect(state('processing')).toBe('confirmed');
    expect(state('completed')).toBe('confirmed');
    expect(state('cancelled')).toBe('cancelled');
  });

  it('M3: un estado sin equivalente queda en null, nunca en un estado por defecto', () => {
    for (const status of ['pending', 'on-hold', 'failed', 'refunded', 'checkout-draft']) {
      expect(wooOrderToOrder({ ...fixture, status }, opts).state).toBeNull();
    }
  });

  it('M4: un cliente invitado no tiene id externo', () => {
    expect(order.customer.externalId).toBeUndefined();
    expect(wooOrderToOrder({ ...fixture, customer_id: 88 }, opts).customer.externalId).toBe('88');
  });

  it('M5: empresa con NIF en la meta, normalizado en mayúsculas y sin espacios', () => {
    const company = {
      ...fixture,
      billing: { ...fixture.billing, company: 'Patinetes SL' },
      meta_data: [{ id: 1, key: '_billing_nif', value: ' b12345678 ' }],
    };
    const c = wooOrderToOrder(company, opts).customer;
    expect(c.vat).toBe('B12345678');
    expect(c.billing.company).toBe('Patinetes SL');
  });

  it('M6: omite el envío a 0 € y mapea los cargos (fee_lines)', () => {
    const o = wooOrderToOrder(
      {
        ...fixture,
        shipping_lines: [{ method_title: 'Recogida en tienda', total: '0.00', total_tax: '0.00' }],
        fee_lines: [{ name: 'Recargo', total: '10.00', total_tax: '2.10' }],
      },
      opts,
    );
    expect(o.shipping).toEqual([]);
    expect(o.fees).toEqual([{ name: 'Recargo', totalExclTax: 10, totalTax: 2.1 }]);
  });

  it('falla de forma permanente con un pedido sin la forma esperada', () => {
    expect(() => wooOrderToOrder({ id: 'x' }, opts)).toThrow(/formato inesperado/);
  });

  it('rechaza pedidos sin líneas o con cantidad 0', () => {
    expect(() => assertOrderSyncable({ ...order, lines: [] })).toThrow(/sin líneas/);
    const zero = order.lines.map((l) => ({ ...l, quantity: 0 }));
    expect(() => assertOrderSyncable({ ...order, lines: zero })).toThrow(/cantidad inválida/);
  });
});
