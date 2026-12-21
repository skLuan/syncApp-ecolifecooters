import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

/** Entorno mínimo válido; cada test cambia lo que necesita. */
const base = {
  JOBS_TOKEN: 'jobs-token-1234567890',
  ADMIN_TOKEN: 'admin-token-1234567890',
  DB_USER: 'u',
  DB_PASSWORD: 'p',
  DB_NAME: 'n',
  WOO_URL: 'https://tienda.example.com',
  WOO_CONSUMER_KEY: 'ck',
  WOO_CONSUMER_SECRET: 'cs',
  WOO_WEBHOOK_SECRET: 'secreto-webhook',
  SYNC_ORDER_STATUSES: 'processing,completed,cancelled',
  ODOO_URL: 'https://demo.odoo.com',
  ODOO_DB: 'demo',
  ODOO_LOGIN: 'api@demo.com',
  ODOO_API_KEY: 'key',
};

describe('loadConfig', () => {
  it('acepta un entorno válido y aplica los valores por defecto', () => {
    const c = loadConfig(base);
    expect(c.SYNC_ORDER_STATUSES).toEqual(['processing', 'completed', 'cancelled']);
    expect(c.ODOO_API).toBe('json2');
    expect(c.ODOO_CONFIRM_ORDERS).toBe(false);
  });

  it('C1: SYNC_ORDER_STATUSES vacío → error al arrancar', () => {
    expect(() => loadConfig({ ...base, SYNC_ORDER_STATUSES: '' })).toThrow(/SYNC_ORDER_STATUSES/);
    expect(() => loadConfig({ ...base, SYNC_ORDER_STATUSES: undefined })).toThrow(
      /SYNC_ORDER_STATUSES/,
    );
  });

  it('C2: un estado que el mapper no sabe traducir → error al arrancar', () => {
    expect(() => loadConfig({ ...base, SYNC_ORDER_STATUSES: 'processing,failed' })).toThrow(
      /failed/,
    );
  });

  it('C3: booleanos estrictos y tokens de al menos 16 caracteres', () => {
    expect(loadConfig({ ...base, ODOO_CONFIRM_ORDERS: '1' }).ODOO_CONFIRM_ORDERS).toBe(true);
    expect(loadConfig({ ...base, ODOO_CONFIRM_ORDERS: 'true' }).ODOO_CONFIRM_ORDERS).toBe(true);
    expect(() => loadConfig({ ...base, ODOO_CONFIRM_ORDERS: 'yes' })).toThrow(
      /ODOO_CONFIRM_ORDERS/,
    );
    expect(() => loadConfig({ ...base, JOBS_TOKEN: 'corto' })).toThrow(/JOBS_TOKEN/);
  });

  it('D13: WOO_VAT_INCLUDED_UNTIL vacío = desactivado; con fecha ISO y zona = Date', () => {
    expect(loadConfig(base).WOO_VAT_INCLUDED_UNTIL).toBeUndefined();
    expect(
      loadConfig({ ...base, WOO_VAT_INCLUDED_UNTIL: '' }).WOO_VAT_INCLUDED_UNTIL,
    ).toBeUndefined();
    const c = loadConfig({ ...base, WOO_VAT_INCLUDED_UNTIL: '2026-12-03T00:00:00Z' });
    expect(c.WOO_VAT_INCLUDED_UNTIL?.toISOString()).toBe('2026-12-03T00:00:00.000Z');
    expect(c.WOO_LEGACY_VAT_RATE).toBe(0.21);
    expect(c.WOO_LEGACY_VAT_EXEMPT_SKUS).toEqual([]);
    expect(
      loadConfig({ ...base, WOO_LEGACY_VAT_EXEMPT_SKUS: 'ECO-W53063, X' })
        .WOO_LEGACY_VAT_EXEMPT_SKUS,
    ).toEqual(['ECO-W53063', 'X']);
    // sin zona horaria sería ambiguo (¿hora del servidor?): se rechaza
    expect(() => loadConfig({ ...base, WOO_VAT_INCLUDED_UNTIL: '2026-12-03' })).toThrow();
    expect(() => loadConfig({ ...base, WOO_LEGACY_VAT_RATE: '21' })).toThrow();
  });

  it('ADR-0023: ODOO_PAYMENT_METHODS acepta JSON válido o vacío y rechaza entradas inválidas', () => {
    expect(loadConfig(base).ODOO_PAYMENT_METHODS).toEqual({});
    expect(loadConfig({ ...base, ODOO_PAYMENT_METHODS: '   ' }).ODOO_PAYMENT_METHODS).toEqual({});
    expect(
      loadConfig({
        ...base,
        ODOO_PAYMENT_METHODS: '{"Stripe":"Stripe","viabill_official":"ViaBill"}',
      }).ODOO_PAYMENT_METHODS,
    ).toEqual({ stripe: 'Stripe', viabill_official: 'ViaBill' });

    expect(() => loadConfig({ ...base, ODOO_PAYMENT_METHODS: '{mal' })).toThrow(
      /ODOO_PAYMENT_METHODS/,
    );
    expect(() => loadConfig({ ...base, ODOO_PAYMENT_METHODS: '["Stripe"]' })).toThrow(
      /ODOO_PAYMENT_METHODS/,
    );
    expect(() => loadConfig({ ...base, ODOO_PAYMENT_METHODS: '{"stripe":""}' })).toThrow(
      /ODOO_PAYMENT_METHODS/,
    );
    expect(() => loadConfig({ ...base, ODOO_PAYMENT_METHODS: '{"stripe":123}' })).toThrow(
      /ODOO_PAYMENT_METHODS/,
    );
  });

  it('ADR-0021: ALERT_SMTP_* opcional por defecto y validado cuando se activa', () => {
    const off = loadConfig(base);
    expect(off.ALERT_SMTP_HOST).toBe('');
    expect(off.ALERT_SMTP_PORT).toBe(465);
    expect(off.ALERT_SMTP_SECURE).toBe(true);
    expect(off.ALERT_EMAIL_TO).toEqual([]);

    const on465 = loadConfig({
      ...base,
      ALERT_SMTP_HOST: 'smtp.hostinger.com',
      ALERT_SMTP_USER: 'alertas@ecolifescooters.com',
      ALERT_SMTP_PASS: 'super-secret',
      ALERT_EMAIL_TO: 'ops@ecolifescooters.com, contabilidad@ecolifescooters.com',
    });
    expect(on465.ALERT_SMTP_SECURE).toBe(true);
    expect(on465.ALERT_EMAIL_FROM).toBe('alertas@ecolifescooters.com');
    expect(on465.ALERT_EMAIL_TO).toEqual([
      'ops@ecolifescooters.com',
      'contabilidad@ecolifescooters.com',
    ]);

    const on587 = loadConfig({
      ...base,
      ALERT_SMTP_HOST: 'smtp.hostinger.com',
      ALERT_SMTP_PORT: '587',
      ALERT_EMAIL_FROM: 'alertas@ecolifescooters.com',
      ALERT_EMAIL_TO: 'ops@ecolifescooters.com',
    });
    expect(on587.ALERT_SMTP_SECURE).toBe(false);

    expect(() =>
      loadConfig({
        ...base,
        ALERT_SMTP_HOST: 'smtp.hostinger.com',
        ALERT_EMAIL_FROM: 'alertas@ecolifescooters.com',
      }),
    ).toThrow(/ALERT_EMAIL_TO/);

    expect(() =>
      loadConfig({
        ...base,
        ALERT_SMTP_HOST: 'smtp.hostinger.com',
        ALERT_EMAIL_FROM: 'alertas@ecolifescooters.com',
        ALERT_EMAIL_TO: 'no-es-email',
      }),
    ).toThrow(/ALERT_EMAIL_TO/);

    expect(() =>
      loadConfig({
        ...base,
        ALERT_SMTP_HOST: 'smtp.hostinger.com',
        ALERT_SMTP_USER: 'alertas@ecolifescooters.com',
        ALERT_EMAIL_TO: 'ops@ecolifescooters.com',
      }),
    ).toThrow(/ALERT_SMTP_PASS/);
  });
});
