import 'dotenv/config';
import { z } from 'zod';
import { WooClient } from '../../src/sources/woo/client.js';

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
