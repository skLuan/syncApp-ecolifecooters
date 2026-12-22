import { describe, expect, it } from 'vitest';
import { PermanentError } from '../src/core/errors.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';
import {
  LOCAL_PICKUP_METHOD_ID,
  LOCAL_PICKUP_TAG_NAME,
  OdooAdapter,
} from '../src/targets/odoo/adapter.js';
import { FakeOdoo } from './fakes/odoo.js';
import localPickupFixture from './fixtures/woo/viabill-cancelado.json' with { type: 'json' };
import fixture from './fixtures/woo-order.json' with { type: 'json' };
import { MemoryIdMap } from './helpers.js';

function createAdapter(odoo: FakeOdoo) {
  return new OdooAdapter(odoo, new MemoryIdMap(), {
    confirmOrders: true,
    shippingProductSku: 'ENVIO',
    feeProductSku: 'CARGO',
    orderRefPrefix: 'WEB-',
  });
}

describe('ADR-0029 v1: Recogida en tienda (local_pickup)', () => {
  it('mapea shippingMethod desde shipping_lines aunque el porte sea 0 € (sin añadir línea ENVIO)', () => {
    const order = wooOrderToOrder(localPickupFixture, { vatMetaKeys: [] });
    expect(order.shipping).toEqual([]);
    expect(order.shippingMethod).toEqual({
      id: LOCAL_PICKUP_METHOD_ID,
      title: 'Recoger tu compra en nuestra tienda de Cornellà de Llobregat',
    });
  });

  it('asigna etiqueta "Recogida en tienda" junto con la de pasarela y anota el método en sale.order.note', async () => {
    const odoo = new FakeOdoo();
    const adapter = createAdapter(odoo);
    const pickupOrder = wooOrderToOrder(
      {
        ...fixture,
        id: 4590,
        number: '4590',
        shipping_lines: [
          {
            method_id: 'local_pickup',
            method_title: 'Recoger tu compra en nuestra tienda de Cornellà de Llobregat',
            total: '0.00',
            total_tax: '0.00',
          },
        ],
        total: '115.00',
      },
      { vatMetaKeys: [] },
    );

    const res = await adapter.upsertOrder(pickupOrder);
    expect(res.alreadyExisted).toBe(false);

    const created = odoo.orders.get(Number(res.targetId));
    expect(created).toBeDefined();

    // Comprueba que tiene AMBAS etiquetas: Stripe + Recogida en tienda
    const tagCmd = created?.tag_ids as [[number, number, number[]]] | undefined;
    const tagIds = tagCmd?.[0]?.[2] ?? [];
    const tagNames = tagIds.map((id) => odoo.tags.find((t) => t.id === id)?.name);
    expect(tagNames).toContain('Stripe');
    expect(tagNames).toContain(LOCAL_PICKUP_TAG_NAME);

    // Comprueba que la nota alerta claramente al almacén y NO crea línea ENVIO
    const createCall = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = (createCall?.params.vals_list as Record<string, unknown>[] | undefined)?.[0];
    expect(String(vals?.note)).toContain(
      'Envío: RECOGIDA EN TIENDA — Recoger tu compra en nuestra tienda de Cornellà de Llobregat (local_pickup)',
    );
    const lines = vals?.order_line as Array<[number, number, { product_id: number }]>;
    expect(lines.some(([, , l]) => l.product_id === odoo.products.get('ENVIO'))).toBe(false);
  });

  it('en flat_rate anota el método de envío en la nota y NO añade la etiqueta Recogida en tienda', async () => {
    const odoo = new FakeOdoo();
    const adapter = createAdapter(odoo);
    const flatRateOrder = wooOrderToOrder(
      {
        ...fixture,
        id: 4591,
        number: '4591',
        shipping_lines: [
          {
            method_id: 'flat_rate',
            method_title: 'Estándar (24h-48h)',
            total: '4.13',
            total_tax: '0.87',
          },
        ],
      },
      { vatMetaKeys: [] },
    );

    const res = await adapter.upsertOrder(flatRateOrder);
    const created = odoo.orders.get(Number(res.targetId));
    const tagCmd = created?.tag_ids as [[number, number, number[]]] | undefined;
    const tagIds = tagCmd?.[0]?.[2] ?? [];
    const tagNames = tagIds.map((id) => odoo.tags.find((t) => t.id === id)?.name);

    const createCall = odoo.calls.find((c) => c.model === 'sale.order' && c.method === 'create');
    const vals = (createCall?.params.vals_list as Record<string, unknown>[] | undefined)?.[0];
    expect(tagNames).toEqual(['Stripe']);
    expect(String(vals?.note)).toContain('Envío: Estándar (24h-48h) (flat_rate)');
    expect(String(vals?.note)).not.toContain('RECOGIDA EN TIENDA');
  });

  it('si falla crm.tag para Recogida en tienda, no bloquea el pedido y deja aviso', async () => {
    const odoo = new FakeOdoo();
    // Falla la segunda búsqueda de crm.tag (la de Recogida en tienda tras Stripe)
    let tagCalls = 0;
    const origCall = odoo.call.bind(odoo);
    odoo.call = async <T>(
      model: string,
      method: string,
      kwargs?: Record<string, unknown>,
      ids?: number[],
    ) => {
      if (model === 'crm.tag' && method === 'search_read') {
        tagCalls += 1;
        if (tagCalls === 2) {
          throw new PermanentError('Sin permiso en crm.tag');
        }
      }
      return origCall<T>(model, method, kwargs, ids);
    };

    const adapter = createAdapter(odoo);
    const pickupOrder = wooOrderToOrder(
      {
        ...fixture,
        id: 4592,
        number: '4592',
        shipping_lines: [
          {
            method_id: 'local_pickup',
            method_title: 'Recogida Cornellà',
            total: '0.00',
            total_tax: '0.00',
          },
        ],
        total: '115.00',
      },
      { vatMetaKeys: [] },
    );

    const res = await adapter.upsertOrder(pickupOrder);
    expect(res.targetId).toBeTruthy();
    expect(res.warnings.some((w) => w.includes(LOCAL_PICKUP_TAG_NAME))).toBe(true);
  });
});
