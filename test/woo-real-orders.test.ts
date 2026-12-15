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
/** Capturados en noviembre, antes de activar el IVA y de que el cliente rellenara los SKU. */
const november = names.filter((n) => String(load(n).date_created_gmt) < '2026-12-01');
/** D13: el IVA se activó en WooCommerce entre el 30-11 y el 03-12 (primer pedido con IVA: 03-12 00:36). */
const legacyVat = { until: new Date('2026-12-03T00:00:00Z'), rate: 0.21 };
const mapLegacy = (name: string) => wooOrderToOrder(load(name), { ...opts, legacyVat });
const sumOf = (o: ReturnType<typeof map>, k: 'totalExclTax' | 'totalTax') =>
  [...o.lines, ...o.shipping, ...o.fees].reduce((s, l) => s + l[k], 0);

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

  it('H12: en noviembre WooCommerce no calculaba IVA: total_tax = 0 y Σ líneas + envío = total cobrado', () => {
    expect(november.length).toBe(7);
    for (const n of november) {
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
    const blocked = november.filter((n) => {
      try {
        assertOrderSyncable(map(n));
        return false;
      } catch (err) {
        expect(err).toBeInstanceOf(PermanentError);
        return true;
      }
    });
    expect(blocked).toEqual(november); // los 7, incluido el que tiene 1 línea con SKU de 7
    const lines = november.flatMap((n) => map(n).lines);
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

  describe('D13: pedidos anteriores a activar el IVA → base = total / 1,21', () => {
    it('convierte cada línea, el envío y el IVA; el total cobrado no cambia', () => {
      for (const n of november) {
        const before = map(n);
        const after = mapLegacy(n);
        expect(after.total, n).toBe(before.total);
        after.lines.forEach((l, i) => {
          const charged = before.lines[i]?.totalExclTax ?? 0;
          expect(l.totalExclTax, n).toBe(Math.round((charged / 1.21) * 100) / 100);
          expect(l.totalExclTax + l.totalTax, n).toBeCloseTo(charged, 2);
        });
        // Odoo suma el 21 % a la base: cada importe con IVA vuelve a ser lo cobrado (±1 céntimo por línea)
        const lineCount = after.lines.length + after.shipping.length + after.fees.length;
        expect(Math.abs(sumOf(after, 'totalExclTax') * 1.21 - after.total), n).toBeLessThanOrEqual(
          0.01 * lineCount,
        );
        expect(after.totalTax, n).toBeCloseTo(sumOf(after, 'totalTax'), 2);
      }
    });

    it('el envío de 4,99 € con IVA incluido pasa a 4,12 € de base, como en los pedidos nuevos', () => {
      expect(mapLegacy('stripe-completado-factura').shipping).toEqual([
        { name: 'Estándar (24h-48h)', totalExclTax: 4.12, totalTax: 0.87 },
      ]);
    });

    it('un pedido posterior a la activación (trae IVA) no se toca', () => {
      const n = 'iva-incluido-cancelado';
      expect(mapLegacy(n)).toEqual(map(n));
      expect(map(n).shipping).toEqual([
        { name: expect.any(String), totalExclTax: 4.12, totalTax: 0.87 },
      ]);
      // ni aunque el corte esté mal puesto después de su fecha: ya desglosa el IVA
      const late = { ...opts, legacyVat: { until: new Date('2027-01-01T00:00:00Z'), rate: 0.21 } };
      expect(wooOrderToOrder(load(n), late)).toEqual(map(n));
    });

    it('un pedido sin impuestos posterior al corte (Canarias, exportación…) no se toca', () => {
      const raw = { ...load('stripe-procesando'), date_created_gmt: '2026-12-10T10:00:00' };
      expect(wooOrderToOrder(raw, { ...opts, legacyVat }).lines).toEqual(
        wooOrderToOrder(raw, opts).lines,
      );
    });

    it('H17: la matrícula DGT (exenta) no se convierte si está en WOO_LEGACY_VAT_EXEMPT_SKUS', () => {
      // Los fixtures de noviembre se capturaron antes de que el cliente pusiera los SKU: se añade aquí.
      const raw = load('viabill-rechazado-varias-lineas') as {
        line_items: { name: string; sku: string }[];
      };
      const withSku = {
        ...raw,
        line_items: raw.line_items.map((l) =>
          /matr[ií]cula/i.test(l.name) ? { ...l, sku: 'ECO-W53063' } : l,
        ),
      };
      const plain = wooOrderToOrder(withSku, opts);
      const converted = wooOrderToOrder(withSku, {
        ...opts,
        legacyVat: { ...legacyVat, exemptSkus: ['ECO-W53063'] },
      });
      const plate = (o: typeof plain) => o.lines.find((l) => l.sku === 'ECO-W53063');
      expect(plate(plain)?.totalExclTax).toBeGreaterThan(0);
      expect(plate(converted)).toEqual(plate(plain)); // 19,99 € de base, sin IVA
      const other = converted.lines.find((l) => l.sku !== 'ECO-W53063' && l.totalExclTax > 0);
      expect(other?.totalTax).toBeGreaterThan(0); // el resto sí se convierte
      expect(converted.total).toBe(plain.total);
    });

    it('H17: en un pedido con IVA hay líneas exentas en WooCommerce (Odoo les sumará el 21 %)', () => {
      const o = map('iva-incluido-cancelado');
      const exempt = o.lines.filter((l) => l.totalExclTax > 0 && l.totalTax === 0);
      expect(exempt.map((l) => l.sku)).toEqual(['ECO-W53063']);
    });
  });
});
