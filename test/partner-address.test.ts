/** ADR-0026: completar direcciones vacías en contactos existentes sin sobrescribir datos. */
import { describe, expect, it } from 'vitest';
import {
  backfillPartnerAddresses,
  formatBackfillReport,
  parseBackfillArgs,
} from '../scripts/lib/backfill.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter } from '../src/targets/odoo/adapter.js';
import { DryRunIdMap, DryRunTarget, DryRunTransport } from '../src/targets/odoo/dry-run.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

const order = wooOrderToOrder(fixture, { vatMetaKeys: ['_billing_nif'] });

function setup() {
  const odoo = new FakeOdoo();
  const idMap = new MemoryIdMap();
  const adapter = new OdooAdapter(odoo, idMap, {
    confirmOrders: false,
    shippingProductSku: 'ENVIO',
    feeProductSku: 'CARGO',
    orderRefPrefix: 'WEB-',
  });
  return { odoo, idMap, adapter };
}

describe('OdooAdapter: ADR-0026 completar direcciones de contactos existentes', () => {
  it('rellena todos los campos vacíos de un contacto existente encontrado por email', async () => {
    const { odoo, adapter } = setup();
    odoo.partners.push({
      id: 150,
      email: 'LAURA.GARCIA@example.com',
      street: false,
      zip: false,
      city: false,
      country_id: false,
      phone: false,
    });

    await adapter.upsertOrder(order);

    const write = odoo.calls.find((c) => c.model === 'res.partner' && c.method === 'write');
    expect(write?.ids).toEqual([150]);
    expect(write?.params.vals).toEqual({
      street: order.customer.billing.line1,
      street2: order.customer.billing.line2,
      zip: order.customer.billing.postcode,
      city: order.customer.billing.city,
      country_id: 68,
      phone: order.customer.phone,
    });
    expect(odoo.partners.find((p) => p.id === 150)).toMatchObject({
      street: order.customer.billing.line1,
      street2: order.customer.billing.line2,
      zip: order.customer.billing.postcode,
      city: order.customer.billing.city,
      country_id: 68,
      phone: order.customer.phone,
    });
  });

  it('nunca sobrescribe campos con valor en Odoo ni mezcla street2 si street ya existe', async () => {
    const { odoo, adapter } = setup();
    odoo.partners.push({
      id: 151,
      email: 'laura.garcia@example.com',
      street: 'Calle Editada en Odoo 99',
      street2: false,
      zip: false,
      city: false,
      country_id: [68, 'Spain'],
      phone: '+34699999999',
    });

    await adapter.upsertOrder({
      ...order,
      customer: { ...order.customer, shipping: undefined },
    });

    const write = odoo.calls.find((c) => c.model === 'res.partner' && c.method === 'write');
    expect(write?.ids).toEqual([151]);
    expect(write?.params.vals).toEqual({
      zip: order.customer.billing.postcode,
      city: order.customer.billing.city,
    });
    // No se consulta res.country porque country_id ya tenía valor y no hay dirección de envío aparte
    expect(odoo.calls.some((c) => c.model === 'res.country')).toBe(false);
    expect(odoo.partners.find((p) => p.id === 151)).toMatchObject({
      street: 'Calle Editada en Odoo 99',
      street2: false,
      phone: '+34699999999',
      zip: '28013',
      city: 'Madrid',
    });
  });

  it('contacto ya completo en Odoo: no ejecuta res.partner.write', async () => {
    const { odoo, adapter } = setup();
    odoo.partners.push({
      id: 152,
      email: 'laura.garcia@example.com',
      street: 'Calle Existente 1',
      zip: '08001',
      city: 'Barcelona',
      country_id: [68, 'Spain'],
      phone: '+34600000001',
    });

    await adapter.upsertOrder(order);

    expect(odoo.calls.some((c) => c.model === 'res.partner' && c.method === 'write')).toBe(false);
  });

  it('contacto ya mapeado en id_map con huecos: completa solo lo vacío', async () => {
    const { odoo, idMap, adapter } = setup();
    odoo.partners.push({
      id: 153,
      email: 'laura.garcia@example.com',
      street: false,
      zip: '28001',
      city: 'Madrid',
      country_id: [68, 'Spain'],
      phone: false,
    });
    await idMap.set('customer', 'woocommerce', 'laura.garcia@example.com', 'odoo', {
      targetId: '153',
    });

    await adapter.upsertOrder(order);

    const write = odoo.calls.find((c) => c.model === 'res.partner' && c.method === 'write');
    expect(write?.ids).toEqual([153]);
    expect(write?.params.vals).toEqual({
      street: order.customer.billing.line1,
      street2: order.customer.billing.line2,
      phone: order.customer.phone,
    });
    expect(odoo.partners.find((p) => p.id === 153)?.zip).toBe('28001');
  });

  it('en dry-run intercepta res.partner.write y oculta datos personales (RGPD)', async () => {
    const odoo = new FakeOdoo();
    odoo.partners.push({ id: 154, email: 'laura.garcia@example.com' });
    const transport = new DryRunTransport(odoo);
    const idMap = new DryRunIdMap(new MemoryIdMap());
    const adapter = new OdooAdapter(transport, idMap, {
      confirmOrders: false,
      shippingProductSku: 'ENVIO',
      feeProductSku: 'CARGO',
      orderRefPrefix: 'WEB-',
    });
    const target = new DryRunTarget(adapter, transport, idMap);

    const res = await target.upsertOrder(order);

    expect(odoo.calls.some((c) => c.model === 'res.partner' && c.method === 'write')).toBe(false);
    const note = (res.notes ?? []).find((n) => n.includes('res.partner.write')) ?? '';
    expect(note).toContain('ids=[154]');
    expect(note).toContain('«oculto»');
    expect(note).not.toContain(order.customer.billing.line1);
    expect(note).not.toContain(order.customer.phone ?? '');
  });
});

describe('backfill-partner-addresses (ADR-0026)', () => {
  it('parseBackfillArgs: por defecto dry-run, valida banderas y rango de fechas', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(parseBackfillArgs([], now)).toEqual({
      after: '2026-11-01',
      before: '2026-12-17',
      dryRun: true,
    });
    expect(parseBackfillArgs(['--dry-run', '2026-11-01', '2026-12-01'], now)).toEqual({
      after: '2026-11-01',
      before: '2026-12-01',
      dryRun: true,
    });
    expect(parseBackfillArgs(['--apply', '2026-11-15', '2026-12-16'], now)).toEqual({
      after: '2026-11-15',
      before: '2026-12-16',
      dryRun: false,
    });
    expect(() => parseBackfillArgs(['--dry-run', '--apply'], now)).toThrow(/a la vez/);
    expect(() => parseBackfillArgs(['--unknown'], now)).toThrow(/desconocida/);
    expect(() => parseBackfillArgs(['2026-12-10', '2026-12-01'], now)).toThrow(/anterior/);
    expect(() => parseBackfillArgs(['16-12-2026'], now)).toThrow(/Formato de fecha/);
  });

  it('en dry-run no escribe nada en Odoo y el informe no filtra datos personales (RGPD)', async () => {
    const odoo = new FakeOdoo();
    odoo.partners.push({ id: 301, email: 'laura.garcia@example.com' });

    const summary = await backfillPartnerAddresses({
      odoo,
      rawOrders: [fixture],
      dryRun: true,
    });

    expect(summary).toMatchObject({
      dryRun: true,
      ordersRead: 1,
      uniqueCustomers: 1,
      updated: 1,
      notFoundInOdoo: 0,
      alreadyComplete: 0,
      errors: [],
    });
    expect(summary.changes).toEqual([
      {
        partnerId: 301,
        orderId: '4521',
        fields: ['street', 'street2', 'zip', 'city', 'country_id', 'phone'],
      },
    ]);
    // Ninguna escritura real salió hacia Odoo
    expect(odoo.calls.some((c) => c.method === 'write' || c.method === 'create')).toBe(false);

    const report = formatBackfillReport(summary, { after: '2026-11-01', before: '2026-12-01' });
    expect(report).toContain('partner #301');
    expect(report).toContain('DRY-RUN');
    expect(report).not.toContain('laura.garcia@example.com');
    expect(report).not.toContain('Laura');
    expect(report).not.toContain('Calle Mayor');
    expect(report).not.toContain('+34600111222');
  });

  it('con --apply completa solo huecos, prioriza el pedido más reciente y no crea contactos', async () => {
    const odoo = new FakeOdoo();
    odoo.partners.push(
      {
        id: 310,
        email: 'laura.garcia@example.com',
        street: false,
        zip: '28000',
        city: false,
        country_id: false,
        phone: '+34611111111',
      },
      {
        id: 311,
        email: 'completo@example.com',
        street: 'Gran Via 1',
        zip: '28013',
        city: 'Madrid',
        country_id: [68, 'Spain'],
        phone: '+34622222222',
      },
    );

    const olderLaura = {
      ...fixture,
      id: 4500,
      number: '4500',
      date_created_gmt: '2026-11-10T09:00:00',
      billing: {
        ...fixture.billing,
        address_1: 'Calle Antigua 1',
        address_2: '',
        city: 'Toledo',
      },
    };
    const newerLaura = {
      ...fixture,
      id: 4521,
      number: '4521',
      date_created_gmt: '2026-11-27T10:15:00',
    };
    const completeCustomer = {
      ...fixture,
      id: 4522,
      number: '4522',
      billing: { ...fixture.billing, email: 'completo@example.com' },
    };
    const missingInOdoo = {
      ...fixture,
      id: 4523,
      number: '4523',
      billing: { ...fixture.billing, email: 'noexiste@example.com' },
    };

    const summary = await backfillPartnerAddresses({
      odoo,
      rawOrders: [olderLaura, newerLaura, completeCustomer, missingInOdoo],
      dryRun: false,
    });

    expect(summary).toMatchObject({
      dryRun: false,
      ordersRead: 4,
      uniqueCustomers: 3,
      updated: 1,
      alreadyComplete: 1,
      notFoundInOdoo: 1,
      errors: [],
    });
    expect(odoo.calls.some((c) => c.method === 'create')).toBe(false);
    expect(odoo.partners.find((p) => p.id === 310)).toMatchObject({
      street: order.customer.billing.line1,
      street2: order.customer.billing.line2,
      zip: '28000',
      city: order.customer.billing.city,
      country_id: 68,
      phone: '+34611111111',
    });
  });
});
