import type { Order, OrderState, StockLevel } from './model.js';

export interface UpsertResult {
  /** ID del registro en el destino */
  targetId: string;
  /** true si ya existía (no se creó nada nuevo) */
  alreadyExisted: boolean;
  /** Avisos no bloqueantes (ej. diferencia de céntimos en el total) */
  warnings: string[];
  /** Mensajes informativos para el historial del job (ej. qué se habría escrito en dry-run). */
  notes?: string[];
  /** Estado al que se llevó el registro en esta llamada; ausente si no cambió. */
  stateChanged?: OrderState;
}

/**
 * Contrato que cumple cada destino (Odoo, Zoho Books, Zoho CRM…).
 * El núcleo no importa nada de un adaptador concreto: lo recibe por configuración.
 */
export interface TargetAdapter {
  readonly name: string;

  /** Comprueba credenciales y conectividad. */
  ping(): Promise<void>;

  /**
   * Crea el pedido si falta (y el cliente si hace falta) y lo lleva a `order.state`.
   * DEBE ser idempotente: llamarlo dos veces con el mismo pedido no puede crear dos registros
   * ni repetir transiciones. Nunca reabre automáticamente un pedido cancelado en el destino.
   */
  upsertOrder(order: Order): Promise<UpsertResult>;

  /** Niveles de stock cambiados desde `since`. Opcional: no todos los destinos tienen inventario. */
  fetchStockChanges?(since: Date): Promise<{ levels: StockLevel[]; cursor: Date }>;
}
