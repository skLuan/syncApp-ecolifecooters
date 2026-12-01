/**
 * Pedidos REALES de noviembre de 2026, anonimizados con scripts/capture-fixture.ts.
 * Fijan cómo es de verdad la tienda (ver PLAN-PRUEBAS.md §2, H11–H15).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PermanentError } from '../src/core/errors.js';
import { assertOrderSyncable } from '../src/core/validate.js';
import { wooOrderToOrder } from '../src/sources/woo/mapper.js';

const dir = new URL('./fixtures/woo/', import.meta.url);
const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8')) as Record<string, unknown>;
const names = readdirSync(dir).map((f) => f.replace(/\.json$/, ''));
const opts = { vatMetaKeys: ['_billing_nif', 'billing_nif', '_billing_vat', 'billing_vat'] };
const map = (name: string) => wooOrderToOrder(load(name), opts);

describe('pedidos reales de WooCommerce (anonimizados)', () => {
  it('el mapper entiende todos los fixtures', () => {
    expect(names.length).toBeGreaterThanOrEqual(7);
    for (const n of names) expect(() => map(n), n).not.toThrow();
  });

  it('M2: estados y pasarelas reales → estado común', () => {
    expect(map('viabill-cancelado')).toMatchObject({
      state: 'cancelled',
      payment: { method: 'viabill_official' },
    });
    expect(map('viabill-fallido').state).toBeNull(); // failed no entra en Odoo (respuesta 1)
    expect(map('stripe-completado-factura')).toMatchObject({
      state: 'confirmed',
      payment: { method: 'stripe' },
    });
    expect(map('stripe-procesando').state).toBe('confirmed');
    // PayPal (ppcp-gateway): tercera pasarela, no estaba documentada
    expect(map('paypal-procesando')).toMatchObject({
      state: 'confirmed',
      payment: { method: 'ppcp-gateway' },
    });
  });

  it('H12: WooCommerce no calcula IVA: total_tax = 0 y Σ líneas + envío = total cobrado', () => {
    for (const n of names) {
      const o = map(n);
      const all = [...o.lines, ...o.shipping, ...o.fees];
      expect(
        all.every((l) => l.totalTax === 0),
        n,
      ).toBe(true);
      const sum = all.reduce((s, l) => s + l.totalExclTax, 0);
      expect(Math.abs(sum - o.total), n).toBeLessThanOrEqual(0.01);
    }
  });

  it('H11: casi todas las líneas llegan sin SKU → hoy el pedido iría a dead', () => {
    const blocked = names.filter((n) => {
      try {
        assertOrderSyncable(map(n));
        return false;
      } catch (err) {
        expect(err).toBeInstanceOf(PermanentError);
        return true;
      }
    });
    expect(blocked).toEqual(names); // los 7, incluido el que tiene 1 línea con SKU de 7
    const lines = names.flatMap((n) => map(n).lines);
    expect(lines.filter((l) => l.sku).length).toBe(1);
  });

  it('regalos a 0 € y recogida en tienda gratis', () => {
    const o = map('viabill-rechazado-varias-lineas');
    expect(o.lines.filter((l) => l.totalExclTax === 0).length).toBe(2);
    // local_pickup a 0 € no genera línea de envío
    expect(map('viabill-cancelado').shipping).toEqual([]);
    expect(map('stripe-completado-factura').shipping).toEqual([
      { name: 'Estándar (24h-48h)', totalExclTax: 4.99, totalTax: 0 },
    ]);
  });

  it('H14: empresa sin NIF: el checkout no guarda NIF en ninguna meta', () => {
    const c = map('empresa-instalacion-con-sku').customer;
    expect(c.billing.company).toBe('Empresa Prueba 7 SL');
    expect(c.vat).toBeUndefined();
  });

  it('H15: la instalación en taller va dentro del precio de la línea (meta _ecolife_install_cost)', () => {
    const raw = load('empresa-instalacion-con-sku') as {
      line_items: { meta_data: { key: string; value: unknown }[] }[];
    };
    const costs = raw.line_items.flatMap((l) =>
      l.meta_data.filter((m) => m.key === '_ecolife_install_cost').map((m) => m.value),
    );
    expect(costs.length).toBeGreaterThan(0);
  });
});
