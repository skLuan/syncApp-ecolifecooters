import type { StateStore, SyncLog } from '../../core/store.js';
import { WooClient, type WooClientOptions } from './client.js';

/**
 * Cliente de WooCommerce en modo pruebas (ADR-0027): lee de verdad y, en vez de escribir
 * (ID del destino en el pedido, stock), deja constancia en `sync_log`.
 */
export class DryRunWooClient extends WooClient {
  constructor(
    opts: WooClientOptions,
    private readonly syncLog: SyncLog,
  ) {
    super(opts);
  }

  override async setOrderMeta(orderId: string, key: string, value: string): Promise<void> {
    await this.syncLog.write({
      entityKey: `order:${orderId}`,
      level: 'info',
      message: `[dry-run] WooCommerce: habría guardado ${key}=${value} en el pedido ${orderId}`,
    });
  }

  override async updateSimpleStock(items: { id: number; stock: number }[]): Promise<void> {
    if (items.length === 0) return;
    await this.syncLog.write({
      entityKey: 'stock',
      level: 'info',
      message: `[dry-run] WooCommerce: habría puesto el stock de ${JSON.stringify(items)}`,
    });
  }

  override async updateVariationStock(
    parentId: number,
    items: { id: number; stock: number }[],
  ): Promise<void> {
    if (items.length === 0) return;
    await this.syncLog.write({
      entityKey: 'stock',
      level: 'info',
      message: `[dry-run] WooCommerce: habría puesto el stock de las variaciones de ${parentId}: ${JSON.stringify(items)}`,
    });
  }
}

/**
 * Estado en modo pruebas: lee el cursor real pero no lo mueve. Si lo moviera, al quitar el
 * dry-run se saltarían los cambios de stock simulados.
 */
export class ReadOnlyStateStore implements StateStore {
  constructor(private readonly inner: StateStore) {}

  get(key: string): Promise<string | null> {
    return this.inner.get(key);
  }

  async set(_key: string, _value: string): Promise<void> {}
}
