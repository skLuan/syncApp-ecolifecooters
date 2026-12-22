/**
 * Modelo común. El núcleo y los adaptadores SOLO hablan en estos tipos.
 * Las fuentes (WooCommerce) traducen hacia aquí; los destinos (Odoo, Zoho…) traducen desde aquí.
 * Importes en unidades monetarias (no céntimos), ya redondeados a 2 decimales.
 */

export interface Address {
  firstName: string;
  lastName: string;
  company?: string;
  line1: string;
  line2?: string;
  city: string;
  postcode: string;
  state?: string;
  /** Código ISO 3166-1 alfa-2, ej. "ES" */
  country: string;
  phone?: string;
  email?: string;
}

export interface Customer {
  /** ID del cliente en la fuente (0/undefined = invitado) */
  externalId?: string;
  email: string;
  name: string;
  phone?: string;
  /** NIF / CIF / VAT */
  vat?: string;
  billing: Address;
  /** Solo si es distinta de la de facturación */
  shipping?: Address;
}

export interface OrderLine {
  externalId: string;
  sku: string;
  name: string;
  quantity: number;
  /** Total de la línea sin impuestos, YA con descuentos/cupones aplicados */
  totalExclTax: number;
  totalTax: number;
}

export interface ChargeLine {
  name: string;
  totalExclTax: number;
  totalTax: number;
}

/** Método de envío elegido en la tienda (ADR-0029), incluso cuando el porte es 0 € (ej. local_pickup). */
export interface ShippingMethod {
  /** ID técnico en la fuente: "flat_rate", "local_pickup", "free_shipping"… */
  id: string;
  /** Título visible para el cliente y almacén. */
  title: string;
}

export interface Payment {
  /** id técnico de la pasarela: "stripe", "viabill"… */
  method: string;
  title: string;
  transactionId?: string;
}

/**
 * Estado común del pedido. Cada fuente traduce sus estados a estos (ver el mapper).
 *  - confirmed: pagado; en el destino debe quedar como pedido confirmado.
 *  - cancelled: cancelado; en el destino debe quedar cancelado (ej. financiación ViaBill rechazada).
 */
export type OrderState = 'confirmed' | 'cancelled';

/**
 * Origen de la venta (ADR-0025), ya normalizado por la fuente: minúsculas, sin espacios
 * sobrantes y con longitud limitada. Cada campo puede faltar.
 */
export interface Attribution {
  /** Quién trajo la visita: "google", "chatgpt.com"… */
  source?: string;
  /** Tipo de tráfico: "organic", "cpc", "referral", "direct"… */
  medium?: string;
  campaign?: string;
}

export interface Order {
  source: 'woocommerce';
  externalId: string;
  number: string;
  /** Estado tal como viene de la fuente (solo para filtrar y para los logs). */
  status: string;
  /** Estado común; null si el estado de la fuente no tiene equivalente. */
  state: OrderState | null;
  currency: string;
  createdAt: string;
  customer: Customer;
  lines: OrderLine[];
  shipping: ChargeLine[];
  /** Método de envío seleccionado (ADR-0029), presente aunque no genere línea de cobro ENVIO. */
  shippingMethod?: ShippingMethod;
  fees: ChargeLine[];
  coupons: string[];
  payment: Payment;
  discountTotal: number;
  totalTax: number;
  total: number;
  customerNote?: string;
  /** Ausente si la fuente no sabe de dónde vino el pedido. */
  attribution?: Attribution;
}

export interface StockLevel {
  sku: string;
  quantity: number;
}
