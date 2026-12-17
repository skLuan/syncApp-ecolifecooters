import { errorMessage } from '../../src/core/errors.js';
import type { Address, Customer } from '../../src/core/model.js';
import { wooOrderToOrder } from '../../src/sources/woo/mapper.js';
import { DryRunTransport } from '../../src/targets/odoo/dry-run.js';
import {
  fillPartnerAddressGaps,
  type OdooPartnerAddress,
  PARTNER_ADDRESS_FIELDS,
} from '../../src/targets/odoo/partner-address.js';
import type { OdooTransport } from '../../src/targets/odoo/transport.js';

export interface BackfillArgs {
  after: string;
  before: string;
  dryRun: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function defaultAfter(): string {
  return '2026-11-01';
}

function defaultBefore(now = new Date()): string {
  const tomorrow = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  return tomorrow.toISOString().slice(0, 10);
}

/**
 * Parsea los argumentos del script de reparación de direcciones (ADR-0026).
 * Por seguridad, funciona en dry-run salvo que se pase `--apply` explícitamente.
 */
export function parseBackfillArgs(argv: string[], now = new Date()): BackfillArgs {
  let sawDryRun = false;
  let sawApply = false;
  const positional: string[] = [];

  for (const arg of argv) {
    if (arg === '--dry-run') {
      sawDryRun = true;
    } else if (arg === '--apply') {
      sawApply = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Opción desconocida: ${arg}. Usa --dry-run o --apply.`);
    } else {
      positional.push(arg);
    }
  }

  if (sawDryRun && sawApply) {
    throw new Error('No se pueden usar --dry-run y --apply a la vez.');
  }
  if (positional.length > 2) {
    throw new Error('Demasiados argumentos. Uso: [--dry-run | --apply] [desde] [hasta]');
  }

  const after = positional[0] ?? defaultAfter();
  const before = positional[1] ?? defaultBefore(now);
  if (!DATE_RE.test(after) || !DATE_RE.test(before)) {
    throw new Error(
      `Formato de fecha inválido (esperado AAAA-MM-DD): desde=${after}, hasta=${before}`,
    );
  }
  if (after >= before) {
    throw new Error(`La fecha "desde" (${after}) debe ser anterior a "hasta" (${before}).`);
  }

  return { after, before, dryRun: !sawApply };
}

export interface BackfillCustomerCandidate {
  customer: Customer;
  latestOrderId: string;
}

function mergeAddress(newer: Address, older: Address): Address {
  const line1 = newer.line1.trim() ? newer.line1 : older.line1;
  const line2 = newer.line1.trim() ? newer.line2 : older.line2;
  return {
    ...newer,
    line1,
    line2: line2 || undefined,
    postcode: newer.postcode.trim() ? newer.postcode : older.postcode,
    city: newer.city.trim() ? newer.city : older.city,
    country: newer.country.trim() ? newer.country : older.country,
    phone: newer.phone?.trim() ? newer.phone : older.phone,
  };
}

/**
 * Extrae clientes únicos por email a partir de pedidos crudos de WooCommerce.
 * Si un cliente hizo varios pedidos, prioriza los datos del más reciente y solo toma de
 * pedidos anteriores los campos que estén vacíos en el más reciente.
 */
export function collectCustomersFromOrders(
  rawOrders: unknown[],
  vatMetaKeys: string[] = [],
): { candidates: BackfillCustomerCandidate[]; skippedInvalid: number } {
  const byEmail = new Map<
    string,
    { customer: Customer; latestOrderId: string; createdAt: string }
  >();
  let skippedInvalid = 0;

  for (const raw of rawOrders) {
    let order: ReturnType<typeof wooOrderToOrder>;
    try {
      order = wooOrderToOrder(raw, { vatMetaKeys });
    } catch {
      skippedInvalid += 1;
      continue;
    }

    const email = order.customer.email;
    const prev = byEmail.get(email);
    if (!prev) {
      byEmail.set(email, {
        customer: order.customer,
        latestOrderId: order.externalId,
        createdAt: order.createdAt,
      });
      continue;
    }

    const currentIsNewer = order.createdAt >= prev.createdAt;
    const newer = currentIsNewer ? order.customer : prev.customer;
    const older = currentIsNewer ? prev.customer : order.customer;
    byEmail.set(email, {
      customer: {
        ...newer,
        phone: newer.phone?.trim() ? newer.phone : older.phone,
        billing: mergeAddress(newer.billing, older.billing),
      },
      latestOrderId: currentIsNewer ? order.externalId : prev.latestOrderId,
      createdAt: currentIsNewer ? order.createdAt : prev.createdAt,
    });
  }

  const candidates = [...byEmail.values()].map(({ customer, latestOrderId }) => ({
    customer,
    latestOrderId,
  }));
  return { candidates, skippedInvalid };
}

export interface BackfillChange {
  partnerId: number;
  orderId: string;
  fields: string[];
}

export interface BackfillError {
  orderId: string;
  message: string;
}

export interface BackfillSummary {
  dryRun: boolean;
  ordersRead: number;
  skippedInvalid: number;
  uniqueCustomers: number;
  notFoundInOdoo: number;
  alreadyComplete: number;
  updated: number;
  changes: BackfillChange[];
  errors: BackfillError[];
}

export interface RunBackfillOptions {
  odoo: OdooTransport;
  rawOrders: unknown[];
  dryRun: boolean;
  vatMetaKeys?: string[];
}

/**
 * Recorre los clientes de los pedidos dados y rellena en Odoo solo los campos de dirección
 * vacíos (ADR-0026). En dry-run envuelve el transporte en `DryRunTransport` (ADR-0027):
 * lee de verdad, pero ninguna escritura sale hacia Odoo.
 */
export async function backfillPartnerAddresses(opts: RunBackfillOptions): Promise<BackfillSummary> {
  const transport: OdooTransport = opts.dryRun ? new DryRunTransport(opts.odoo) : opts.odoo;
  const { candidates, skippedInvalid } = collectCustomersFromOrders(
    opts.rawOrders,
    opts.vatMetaKeys ?? [],
  );

  const countryCache = new Map<string, number | false>();
  const resolveCountry = async (code: string): Promise<number | false> => {
    const key = code.trim().toUpperCase();
    if (!key) return false;
    const cached = countryCache.get(key);
    if (cached !== undefined) return cached;
    const rows = await transport.call<{ id: number }[]>('res.country', 'search_read', {
      domain: [['code', '=', key]],
      fields: ['id'],
      limit: 1,
    });
    const id = rows[0]?.id ?? false;
    countryCache.set(key, id);
    return id;
  };

  const summary: BackfillSummary = {
    dryRun: opts.dryRun,
    ordersRead: opts.rawOrders.length,
    skippedInvalid,
    uniqueCustomers: candidates.length,
    notFoundInOdoo: 0,
    alreadyComplete: 0,
    updated: 0,
    changes: [],
    errors: [],
  };

  for (const { customer, latestOrderId } of candidates) {
    try {
      const found = await transport.call<OdooPartnerAddress[]>('res.partner', 'search_read', {
        domain: [
          ['email', '=ilike', customer.email],
          ['parent_id', '=', false],
        ],
        fields: ['id', ...PARTNER_ADDRESS_FIELDS],
        limit: 1,
      });
      const partner = found[0];
      if (!partner) {
        summary.notFoundInOdoo += 1;
        continue;
      }

      const fields = await fillPartnerAddressGaps(transport, partner, customer, resolveCountry);
      if (fields.length === 0) {
        summary.alreadyComplete += 1;
      } else {
        summary.updated += 1;
        summary.changes.push({ partnerId: partner.id, orderId: latestOrderId, fields });
      }
    } catch (err) {
      summary.errors.push({ orderId: latestOrderId, message: errorMessage(err) });
    }
  }

  return summary;
}

/** Informe legible sin ningún dato personal (RGPD): solo IDs, nombres de campos y recuentos. */
export function formatBackfillReport(
  s: BackfillSummary,
  range?: { after: string; before: string },
): string {
  const mode = s.dryRun ? 'DRY-RUN (sin escribir en Odoo)' : 'APLICADO (escritura real en Odoo)';
  const lines: string[] = [
    `Reparación de direcciones de contactos (ADR-0026) · ${mode}`,
    ...(range ? [`Rango de pedidos (UTC): ${range.after} → ${range.before}`] : []),
    `Pedidos leídos: ${s.ordersRead} · descartados sin email/inválidos: ${s.skippedInvalid}`,
    `Clientes únicos: ${s.uniqueCustomers} · sin contacto en Odoo: ${s.notFoundInOdoo} · ya completos: ${s.alreadyComplete}`,
    s.dryRun
      ? `Contactos que se completarían: ${s.updated}`
      : `Contactos completados: ${s.updated}`,
  ];

  if (s.changes.length) {
    lines.push('');
    lines.push(
      s.dryRun
        ? 'Cambios previstos (sin datos personales):'
        : 'Cambios aplicados (sin datos personales):',
    );
    for (const c of s.changes) {
      lines.push(`  partner #${c.partnerId} (pedido #${c.orderId}): ${c.fields.join(', ')}`);
    }
  }

  if (s.errors.length) {
    lines.push('');
    lines.push(`Errores (${s.errors.length}):`);
    for (const e of s.errors) {
      lines.push(`  pedido #${e.orderId}: ${e.message}`);
    }
  }

  if (s.dryRun) {
    lines.push('');
    lines.push('[dry-run] No se escribió nada en Odoo. Pasa --apply para aplicar los cambios.');
  }

  return lines.join('\n');
}
