/** ADR-0025: origen de la venta (UTM) de WooCommerce a Odoo. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PermanentError, RetryableError } from '../src/core/errors.js';
import type { Order } from '../src/core/model.js';
import { normalizeUtm, wooOrderToOrder } from '../src/sources/woo/mapper.js';
import { OdooAdapter } from '../src/targets/odoo/adapter.js';
import { FakeOdoo } from './fakes/odoo.js';
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

const opts = { vatMetaKeys: [] };
const real = (name: string) =>
  wooOrderToOrder(
    JSON.parse(readFileSync(new URL(`./fixtures/woo/${name}.json`, import.meta.url), 'utf8')),
    opts,
  );
const withMeta = (meta: Record<string, string>) =>
  wooOrderToOrder(
    {
      ...fixture,
      meta_data: Object.entries(meta).map(([k, value]) => ({
        key: `_wc_order_attribution_${k}`,
        value,
      })),
    },
    opts,
  );

describe('mapper: atribución de WooCommerce', () => {
  it('pedidos reales: buscador orgánico, utm sin medio y tráfico directo', () => {
    expect(real('paypal-procesando').attribution).toEqual({
      source: 'google',
      medium: 'organic',
    });
    // source_type "utm" sin utm_medium: no se inventa el medio
    expect(real('iva-incluido-cancelado').attribution).toEqual({ source: 'chatgpt.com' });
    // typein: "(direct)" no es un origen; el medio sale de source_type
    expect(real('stripe-procesando').attribution).toEqual({ medium: 'direct' });
  });

  it('sin utm_source usa el dominio del referrer, sin www', () => {
    expect(
      withMeta({ source_type: 'referral', referrer: 'https://www.Forocoches.com/tema/123' })
        .attribution,
    ).toEqual({ source: 'forocoches.com', medium: 'referral' });
  });

  it('normaliza mayúsculas, espacios y longitud; lleva la campaña', () => {
    expect(
      withMeta({
        source_type: 'utm',
        utm_source: '  Google ',
        utm_medium: 'CPC',
        utm_campaign: 'Black   Friday 2026',
      }).attribution,
    ).toEqual({ source: 'google', medium: 'cpc', campaign: 'black friday 2026' });
    expect(normalizeUtm('x'.repeat(200))).toHaveLength(64);
    expect(normalizeUtm('(none)')).toBeUndefined();
    expect(normalizeUtm(42)).toBeUndefined();
  });

  it('sin metas de atribución no hay bloque attribution', () => {
    expect(wooOrderToOrder(fixture, opts).attribution).toBeUndefined();
    expect(withMeta({ source_type: 'unknown', referrer: 'no es una url' }).attribution).toBe(
      undefined,
    );
  });

  it('no lee user_agent ni datos del dispositivo', () => {
    const o = withMeta({ utm_source: 'google', user_agent: 'Mozilla/5.0', device_type: 'Mobile' });
    expect(JSON.stringify(o.attribution)).not.toMatch(/mozilla|mobile/i);
  });
});

describe('OdooAdapter: UTM en el pedido de venta', () => {
  const base = wooOrderToOrder(fixture, opts);
  const order: Order = {
    ...base,
    attribution: { source: 'google', medium: 'cpc', campaign: 'black_friday' },
  };
  const setup = () => {
    const odoo = new FakeOdoo();
    const adapter = new OdooAdapter(odoo, new MemoryIdMap(), {
      confirmOrders: false,
      shippingProductSku: 'ENVIO',
      feeProductSku: 'CARGO',
      orderRefPrefix: 'WEB-',
    });
    return { odoo, adapter };
  };
  const createVals = (odoo: FakeOdoo) =>
    (
      (odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create')?.params
        .vals_list ?? []) as Record<string, unknown>[]
    )[0];

  it('crea los UTM que faltan y los asigna al pedido; Documento de origen no cambia', async () => {
    const { odoo, adapter } = setup();
    await adapter.upsertOrder(order);

    expect(odoo.utm.get('utm.source')).toEqual([{ id: 700, name: 'google' }]);
    expect(odoo.utm.get('utm.campaign')).toEqual([
      { id: 702, name: 'black_friday', title: 'black_friday' },
    ]);
    expect(createVals(odoo)).toMatchObject({
      source_id: 700,
      medium_id: 701,
      campaign_id: 702,
      origin: 'WooCommerce #4521',
    });
  });

  it('reutiliza los existentes sin distinguir mayúsculas, incluidos los archivados', async () => {
    const { odoo, adapter } = setup();
    odoo.utm.set('utm.source', [{ id: 5, name: 'Google' }]);
    await adapter.upsertOrder(order);

    expect(odoo.utm.get('utm.source')).toHaveLength(1);
    expect(createVals(odoo)).toMatchObject({ source_id: 5 });
    const search = odoo.calls.find((c) => c.model === 'utm.campaign');
    // "_" escapado: si no, =ilike lo tomaría como comodín ("black-friday" también encajaría)
    expect(search?.params).toMatchObject({
      domain: [['name', '=ilike', 'black\\_friday']],
      context: { active_test: false },
    });
  });

  it('cachea los IDs: el segundo pedido no vuelve a buscar en utm.*', async () => {
    const { odoo, adapter } = setup();
    await adapter.upsertOrder(order);
    const before = odoo.calls.filter((c) => c.model.startsWith('utm.')).length;
    await adapter.upsertOrder({ ...order, externalId: '9999', number: '9999' });
    expect(odoo.calls.filter((c) => c.model.startsWith('utm.')).length).toBe(before);
  });

  it('un error permanente en UTM solo avisa: el pedido se crea sin ese campo', async () => {
    const { odoo, adapter } = setup();
    odoo.failNext('utm.medium.create', new PermanentError('Odoo AccessError: sin permiso'));
    const res = await adapter.upsertOrder(order);

    expect(res.alreadyExisted).toBe(false);
    expect(res.warnings).toEqual([expect.stringContaining('utm.medium "cpc"')]);
    expect(createVals(odoo)).not.toHaveProperty('medium_id');
    expect(createVals(odoo)).toMatchObject({ source_id: 700 });
  });

  it('un error de red en UTM se reintenta: no se crea el pedido', async () => {
    const { odoo, adapter } = setup();
    odoo.failNext('utm.source.search_read', new RetryableError('Odoo 502'));
    await expect(adapter.upsertOrder(order)).rejects.toThrow(RetryableError);
    expect(odoo.methods()).not.toContain('sale.order.create');
  });

  it('pedido sin atribución: no toca utm.* ni pone campos de seguimiento', async () => {
    const { odoo, adapter } = setup();
    await adapter.upsertOrder(base);
    expect(odoo.calls.some((c) => c.model.startsWith('utm.'))).toBe(false);
    expect(createVals(odoo)).not.toHaveProperty('source_id');
  });
});
