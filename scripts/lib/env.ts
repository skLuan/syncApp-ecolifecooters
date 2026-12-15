import 'dotenv/config';
import { z } from 'zod';
import { WooClient } from '../../src/sources/woo/client.js';
import { createTransport, type OdooTransport } from '../../src/targets/odoo/transport.js';

/** Solo las variables de WooCommerce: los scripts no necesitan BD ni Odoo. */
export function wooClientFromEnv(): WooClient {
  const env = z
    .object({
      WOO_URL: z.url(),
      WOO_CONSUMER_KEY: z.string().min(1),
      WOO_CONSUMER_SECRET: z.string().min(1),
    })
    .parse(process.env);
  return new WooClient({
    baseUrl: env.WOO_URL,
    consumerKey: env.WOO_CONSUMER_KEY,
    consumerSecret: env.WOO_CONSUMER_SECRET,
    timeoutMs: 60_000,
  });
}

/** Solo las variables de Odoo, para scripts de solo lectura. */
export function odooFromEnv(): {
  odoo: OdooTransport;
  url: string;
  shippingSku: string;
  feeSku: string;
} {
  const env = z
    .object({
      ODOO_URL: z.url(),
      ODOO_DB: z.string().min(1),
      ODOO_LOGIN: z.string().min(1),
      ODOO_API_KEY: z.string().min(1),
      ODOO_API: z.enum(['json2', 'jsonrpc']).default('json2'),
      ODOO_SHIPPING_PRODUCT_SKU: z.string().default('ENVIO'),
      ODOO_FEE_PRODUCT_SKU: z.string().default('CARGO'),
    })
    .parse(process.env);
  return {
    odoo: createTransport(env.ODOO_API, {
      url: env.ODOO_URL,
      db: env.ODOO_DB,
      login: env.ODOO_LOGIN,
      apiKey: env.ODOO_API_KEY,
      timeoutMs: 60_000,
    }),
    url: env.ODOO_URL,
    shippingSku: env.ODOO_SHIPPING_PRODUCT_SKU,
    feeSku: env.ODOO_FEE_PRODUCT_SKU,
  };
}
