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
});
