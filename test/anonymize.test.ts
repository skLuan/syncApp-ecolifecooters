import { describe, expect, it } from 'vitest';
import { anonymizeWooOrder, leakedValues } from '../scripts/lib/anonymize.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';

/** Pedido inventado con datos personales de mentira en todos los sitios donde los pone Woo. */
const raw = {
  id: 57330,
  number: '57330',
  status: 'cancelled',
  currency: 'EUR',
  date_created_gmt: '2026-11-30T18:55:00',
  customer_id: 0,
  customer_note: 'Llamar a Pepa antes',
  customer_ip_address: '31.221.0.1',
  customer_user_agent: 'Mozilla/5.0 Pepa',
  order_key: 'wc_order_SECRETKEY',
  payment_url: 'https://tienda/pay/SECRETKEY',
  transaction_id: 'pi_REALTX123',
  discount_total: '0.00',
  total: '1390.00',
  total_tax: '0.00',
  payment_method: 'viabill_official',
  payment_method_title: 'ViaBill',
  billing: {
    first_name: 'Josefa',
    last_name: 'Martínez Puig',
    company: 'Patinetes Puig SL',
    address_1: 'Carrer de Sovelles, 13',
    address_2: 'Ático',
    city: 'Barcelona',
    state: 'B',
    postcode: '08038',
    country: 'ES',
    email: 'josefa.puig@gmail.com',
    phone: '+34692000111',
  },
  shipping: {
    first_name: 'Josefa',
    last_name: 'Martínez Puig',
    company: 'Patinetes Puig SL',
    address_1: 'Carrer de Sovelles, 13',
    address_2: 'Ático',
    city: 'Barcelona',
    state: 'B',
    postcode: '08038',
    country: 'ES',
    phone: '+34692000111',
  },
  line_items: [
    {
      id: 1,
      name: 'Rovoron S7 DGT',
      product_id: 55806,
      variation_id: 0,
      quantity: 1,
      total: '1390.00',
      total_tax: '0.00',
      sku: '',
      meta_data: [
        { id: 1, key: '_ecolife_requires_install', value: 'no' },
        { id: 2, key: '_reduced_stock', value: '1' },
      ],
    },
  ],
  shipping_lines: [
    { method_id: 'local_pickup', method_title: 'Recoger', total: '0.00', total_tax: '0.00' },
  ],
  meta_data: [
    { id: 1, key: 'viabill_status', value: 'cancelled' },
    { id: 2, key: '_billing_nif', value: '47111222K' },
    { id: 3, key: '_ppcp_paypal_payer_email', value: 'pepa@paypal.example' },
    { id: 4, key: '_stripe_customer_id', value: 'cus_REAL999' },
    { id: 5, key: '_wc_order_attribution_user_agent', value: 'Mozilla/5.0 Pepa' },
  ],
  wpo_wcpdf_invoice_number: '2026-0042',
};

describe('anonymizeWooOrder (RGPD)', () => {
  const fx = anonymizeWooOrder(raw, 3);
  const text = JSON.stringify(fx);

  it('no deja ningún dato personal del pedido original', () => {
    expect(leakedValues(raw, fx)).toEqual([]);
    for (const v of [
      'Josefa',
      'Puig',
      'Sovelles',
      'gmail',
      '692000111',
      '47111222K',
      '31.221',
      'SECRETKEY',
      'REALTX',
      'cus_REAL',
      'pepa@',
      '2026-0042',
      'Llamar',
    ]) {
      expect(text).not.toContain(v);
    }
  });

  it('descarta los campos y metas que no están en la lista blanca', () => {
    expect(fx).not.toHaveProperty('customer_ip_address');
    expect(fx).not.toHaveProperty('payment_url');
    expect(fx).not.toHaveProperty('order_key');
    const keys = (fx.meta_data as { key: string }[]).map((m) => m.key);
    expect(keys).toEqual(['viabill_status', '_billing_nif']);
    const lineKeys = (
      (fx.line_items as { meta_data: { key: string }[] }[])[0]?.meta_data ?? []
    ).map((m) => m.key);
    expect(lineKeys).toEqual(['_ecolife_requires_install']);
  });

  it('conserva importes, productos, estado, pasarela y la provincia del CP', () => {
    expect(fx).toMatchObject({
      id: 90003,
      number: '90003',
      status: 'cancelled',
      total: '1390.00',
      payment_method: 'viabill_official',
      transaction_id: 'pi_TEST3',
    });
    expect((fx.billing as { postcode: string }).postcode).toBe('08001');
    expect((fx.line_items as { product_id: number }[])[0]?.product_id).toBe(55806);
    expect((fx.meta_data as { key: string; value: string }[])[1]?.value).toBe('00000000T');
  });

  it('mantiene igual el envío si era igual a la facturación, y el mapper lo entiende', () => {
    const order = wooOrderToOrder(fx, { vatMetaKeys: ['_billing_nif'] });
    expect(order.customer.shipping).toBeUndefined();
    expect(order.customer.email).toBe('cliente-3@example.com');
    expect(order.customer.vat).toBe('00000000T');
    expect(order.state).toBe('cancelled');
  });
});
