import type { Customer } from '../../core/model.js';
import type { OdooTransport } from './transport.js';

/** Campos de contacto que ADR-0026 completa si están vacíos en Odoo (nunca sobrescribe). */
export const PARTNER_ADDRESS_FIELDS = [
  'street',
  'street2',
  'zip',
  'city',
  'country_id',
  'phone',
] as const;

export interface OdooPartnerAddress {
  id: number;
  street?: string | false | null;
  street2?: string | false | null;
  zip?: string | false | null;
  city?: string | false | null;
  country_id?: number | [number, string] | false | null;
  phone?: string | false | null;
}

/** En Odoo un campo vacío llega como `false`, `null`, `undefined` o cadena en blanco. */
export function isEmptyOdooValue(value: unknown): boolean {
  if (value === false || value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

/**
 * Calcula los campos de dirección vacíos en Odoo que se pueden completar con los datos de
 * facturación del cliente (ADR-0026). Nunca devuelve un campo que ya tenga valor en Odoo.
 * `street2` solo se rellena cuando también faltaba `street`, para no mezclar líneas de dos
 * direcciones distintas si la calle ya fue editada a mano en Odoo.
 */
export function missingPartnerAddressVals(
  current: Omit<OdooPartnerAddress, 'id'>,
  customer: Customer,
  countryId: number | false,
): Record<string, string | number> {
  const vals: Record<string, string | number> = {};
  const billing = customer.billing;

  const street = billing.line1.trim();
  if (isEmptyOdooValue(current.street) && street) {
    vals.street = street;
    const street2 = billing.line2?.trim() ?? '';
    if (isEmptyOdooValue(current.street2) && street2) {
      vals.street2 = street2;
    }
  }

  const zip = billing.postcode.trim();
  if (isEmptyOdooValue(current.zip) && zip) {
    vals.zip = zip;
  }

  const city = billing.city.trim();
  if (isEmptyOdooValue(current.city) && city) {
    vals.city = city;
  }

  if (isEmptyOdooValue(current.country_id) && countryId !== false) {
    vals.country_id = countryId;
  }

  const phone = (customer.phone || billing.phone || '').trim();
  if (isEmptyOdooValue(current.phone) && phone) {
    vals.phone = phone;
  }

  return vals;
}

/**
 * Completa en Odoo solo los campos vacíos de un contacto existente.
 * Devuelve los nombres de los campos escritos (sin valores, apto para logs RGPD).
 */
export async function fillPartnerAddressGaps(
  odoo: OdooTransport,
  partner: OdooPartnerAddress,
  customer: Customer,
  resolveCountry: (code: string) => Promise<number | false>,
): Promise<string[]> {
  const countryId =
    isEmptyOdooValue(partner.country_id) && customer.billing.country
      ? await resolveCountry(customer.billing.country)
      : false;
  const vals = missingPartnerAddressVals(partner, customer, countryId);
  const fields = Object.keys(vals);
  if (fields.length === 0) return [];

  await odoo.call('res.partner', 'write', { vals }, [partner.id]);
  return fields;
}
