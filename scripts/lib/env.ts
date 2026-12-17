import 'dotenv/config';
import { z } from 'zod';
import { paymentMethodsSchema } from '../../src/config.js';
import { WooClient } from '../../src/sources/woo/client.js';
import { WOO_STATUS_TO_STATE, type WooMapperOptions } from '../../src/sources/woo/mapper.js';
import type { OdooAdapterOptions } from '../../src/targets/odoo/adapter.js';
import { createTransport, type OdooTransport } from '../../src/targets/odoo/transport.js';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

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

/** Solo las variables de Odoo, para scripts sin base de datos. */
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

/** Opciones de mapeo y adaptador leídas desde `.env` (sin exigir variables de BD ni HTTP). */
export function syncOptionsFromEnv(rawEnv: NodeJS.ProcessEnv = process.env): {
  mapperOptions: WooMapperOptions;
  adapterOptions: OdooAdapterOptions;
  syncStatuses: string[];
} {
  const env = z
    .object({
      SYNC_ORDER_STATUSES: csv,
      WOO_VAT_META_KEYS: csv,
      WOO_VAT_INCLUDED_UNTIL: z
        .union([z.literal(''), z.iso.datetime({ offset: true })])
        .optional()
        .transform((v) => (v ? new Date(v) : undefined)),
      WOO_LEGACY_VAT_RATE: z.coerce.number().min(0).max(1).default(0.21),
      WOO_LEGACY_VAT_EXEMPT_SKUS: csv,
      ODOO_CONFIRM_ORDERS: bool,
      ODOO_SHIPPING_PRODUCT_SKU: z.string().default('ENVIO'),
      ODOO_FEE_PRODUCT_SKU: z.string().default('CARGO'),
      ODOO_ORDER_REF_PREFIX: z.string().default('WEB-'),
      ODOO_PAYMENT_METHODS: paymentMethodsSchema,
    })
    .parse(rawEnv);

  const syncStatuses = env.SYNC_ORDER_STATUSES.length
    ? env.SYNC_ORDER_STATUSES
    : Object.keys(WOO_STATUS_TO_STATE);

  return {
    mapperOptions: {
      vatMetaKeys: env.WOO_VAT_META_KEYS,
      legacyVat: env.WOO_VAT_INCLUDED_UNTIL
        ? {
            until: env.WOO_VAT_INCLUDED_UNTIL,
            rate: env.WOO_LEGACY_VAT_RATE,
            exemptSkus: env.WOO_LEGACY_VAT_EXEMPT_SKUS,
          }
        : undefined,
    },
    adapterOptions: {
      confirmOrders: env.ODOO_CONFIRM_ORDERS,
      shippingProductSku: env.ODOO_SHIPPING_PRODUCT_SKU,
      feeProductSku: env.ODOO_FEE_PRODUCT_SKU,
      orderRefPrefix: env.ODOO_ORDER_REF_PREFIX,
      paymentMethods: env.ODOO_PAYMENT_METHODS,
    },
    syncStatuses,
  };
}
