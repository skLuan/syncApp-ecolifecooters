import 'dotenv/config';
import { z } from 'zod';
import { WOO_STATUS_TO_STATE } from './sources/woo/mapper.js';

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

const optionalInt = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? Number.parseInt(v, 10) : undefined));

/** ADR-0023: tabla JSON pasarela WooCommerce → nombre del método de pago entrante en Odoo. */
export const paymentMethodsSchema = z
  .string()
  .default('')
  .transform((raw, ctx): Record<string, string> => {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      ctx.addIssue({
        code: 'custom',
        message:
          'debe ser un objeto JSON válido, ej. {"stripe":"Stripe","viabill_official":"ViaBill"}',
      });
      return z.NEVER;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      ctx.addIssue({
        code: 'custom',
        message: 'debe ser un objeto JSON clave → valor (ej. {"stripe":"Stripe"})',
      });
      return z.NEVER;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = k.trim().toLowerCase();
      const val = typeof v === 'string' ? v.trim() : '';
      if (!key || !val) {
        ctx.addIssue({
          code: 'custom',
          message: `entrada inválida "${k}": clave y valor deben ser texto no vacío`,
        });
        return z.NEVER;
      }
      out[key] = val;
    }
    return out;
  });

const optionalBool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1'));

const emailAddress = z.email();

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    PUBLIC_URL: z.string().default('http://localhost:3000'),

    JOBS_TOKEN: z.string().min(16, 'JOBS_TOKEN debe tener al menos 16 caracteres'),
    ADMIN_TOKEN: z.string().min(16, 'ADMIN_TOKEN debe tener al menos 16 caracteres'),

    DB_HOST: z.string().default('127.0.0.1'),
    DB_PORT: z.coerce.number().int().default(3306),
    DB_USER: z.string(),
    DB_PASSWORD: z.string(),
    DB_NAME: z.string(),
    RUN_MIGRATIONS_ON_START: bool,

    WOO_URL: z.url(),
    WOO_CONSUMER_KEY: z.string(),
    WOO_CONSUMER_SECRET: z.string(),
    WOO_WEBHOOK_SECRET: z.string().min(8),
    SYNC_ORDER_STATUSES: csv.superRefine((statuses, ctx) => {
      if (statuses.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'vacío: no se sincronizaría ningún pedido (ej. processing,completed,cancelled)',
        });
      }
      const unknown = statuses.filter((s) => !Object.hasOwn(WOO_STATUS_TO_STATE, s));
      if (unknown.length) {
        ctx.addIssue({
          code: 'custom',
          message: `estados sin equivalente en el modelo común: ${unknown.join(', ')}. Válidos: ${Object.keys(WOO_STATUS_TO_STATE).join(', ')}`,
        });
      }
    }),
    WOO_VAT_META_KEYS: csv,
    /** D13: pedidos creados antes de esta fecha (ISO con zona) y sin impuestos llevan el IVA incluido. */
    WOO_VAT_INCLUDED_UNTIL: z
      .union([z.literal(''), z.iso.datetime({ offset: true })])
      .optional()
      .transform((v) => (v ? new Date(v) : undefined)),
    WOO_LEGACY_VAT_RATE: z.coerce.number().min(0).max(1).default(0.21),
    /** D13: SKU exentos de IVA (ej. matrícula DGT) que no se convierten en esos pedidos. */
    WOO_LEGACY_VAT_EXEMPT_SKUS: csv,

    TARGET: z.enum(['odoo']).default('odoo'),
    /** ADR-0027: lee de Odoo y WooCommerce pero no escribe en ninguno; los jobs acaban en dry_run. */
    SYNC_DRY_RUN: bool,

    ODOO_URL: z.url(),
    ODOO_DB: z.string(),
    ODOO_LOGIN: z.string(),
    ODOO_API_KEY: z.string(),
    ODOO_API: z.enum(['json2', 'jsonrpc']).default('json2'),
    ODOO_CONFIRM_ORDERS: bool,
    ODOO_SHIPPING_PRODUCT_SKU: z.string().default('ENVIO'),
    ODOO_FEE_PRODUCT_SKU: z.string().default('CARGO'),
    ODOO_ORDER_REF_PREFIX: z.string().default('WEB-'),
    /** ADR-0023: pasarela WooCommerce → método de pago entrante en Odoo (JSON). Vacío = desactivado. */
    ODOO_PAYMENT_METHODS: paymentMethodsSchema,

    STOCK_SYNC_ENABLED: bool,
    ODOO_STOCK_LOCATION_ID: optionalInt,

    /** ADR-0021: alertas por email vía SMTP (vacío = solo LogNotifier). */
    ALERT_SMTP_HOST: z.string().trim().default(''),
    ALERT_SMTP_PORT: z.coerce.number().int().positive().default(465),
    ALERT_SMTP_SECURE: optionalBool,
    ALERT_SMTP_USER: z.string().trim().default(''),
    ALERT_SMTP_PASS: z.string().default(''),
    ALERT_EMAIL_FROM: z.string().trim().default(''),
    ALERT_EMAIL_TO: csv,
    ALERT_SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),

    JOBS_BATCH_SIZE: z.coerce.number().int().positive().default(20),
    JOBS_TIME_BUDGET_MS: z.coerce.number().int().positive().default(25_000),
    JOBS_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  })
  .superRefine((env, ctx) => {
    if (!env.ALERT_SMTP_HOST) return;

    if (env.ALERT_EMAIL_TO.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALERT_EMAIL_TO'],
        message:
          'obligatorio cuando ALERT_SMTP_HOST está configurado (uno o más emails separados por coma)',
      });
    } else {
      for (const addr of env.ALERT_EMAIL_TO) {
        if (!emailAddress.safeParse(addr).success) {
          ctx.addIssue({
            code: 'custom',
            path: ['ALERT_EMAIL_TO'],
            message: `email destinatario inválido: "${addr}"`,
          });
        }
      }
    }

    const from = env.ALERT_EMAIL_FROM || env.ALERT_SMTP_USER;
    if (!from || !emailAddress.safeParse(from).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALERT_EMAIL_FROM'],
        message:
          'se requiere un email remitente válido en ALERT_EMAIL_FROM (o ALERT_SMTP_USER) cuando ALERT_SMTP_HOST está activo',
      });
    }

    if (
      (env.ALERT_SMTP_USER && !env.ALERT_SMTP_PASS) ||
      (!env.ALERT_SMTP_USER && env.ALERT_SMTP_PASS)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALERT_SMTP_PASS'],
        message: 'ALERT_SMTP_USER y ALERT_SMTP_PASS deben configurarse juntos',
      });
    }
  })
  .transform((env) => ({
    ...env,
    ALERT_SMTP_SECURE: env.ALERT_SMTP_SECURE ?? env.ALERT_SMTP_PORT === 465,
    ALERT_EMAIL_FROM: env.ALERT_EMAIL_FROM || (env.ALERT_SMTP_HOST ? env.ALERT_SMTP_USER : ''),
  }));

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuración inválida. Revisa las variables de entorno:\n${issues}`);
  }
  return parsed.data;
}
