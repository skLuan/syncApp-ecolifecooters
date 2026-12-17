import type { Config } from '../config.js';
import type { IdMap } from '../core/store.js';
import type { TargetAdapter } from '../core/target.js';
import { OdooAdapter } from './odoo/adapter.js';
import { DryRunIdMap, DryRunTarget, DryRunTransport } from './odoo/dry-run.js';
import { createTransport } from './odoo/transport.js';

/**
 * Registro de destinos. Para sumar Zoho:
 *   1. crear src/targets/zoho-books/adapter.ts que implemente TargetAdapter
 *   2. añadir el valor a TARGET en config.ts
 *   3. añadir el case aquí
 * El núcleo no cambia.
 *
 * Con SYNC_DRY_RUN=true, el adaptador recibe un transporte y un id_map que no escriben
 * (ADR-0027) y el destino devuelve como notas lo que habría hecho.
 */
export function createTarget(config: Config, idMap: IdMap): TargetAdapter {
  switch (config.TARGET) {
    case 'odoo': {
      const real = createTransport(config.ODOO_API, {
        url: config.ODOO_URL,
        db: config.ODOO_DB,
        login: config.ODOO_LOGIN,
        apiKey: config.ODOO_API_KEY,
      });
      const transport = config.SYNC_DRY_RUN ? new DryRunTransport(real) : real;
      const ids = config.SYNC_DRY_RUN ? new DryRunIdMap(idMap) : idMap;
      const adapter = new OdooAdapter(transport, ids, {
        confirmOrders: config.ODOO_CONFIRM_ORDERS,
        shippingProductSku: config.ODOO_SHIPPING_PRODUCT_SKU,
        feeProductSku: config.ODOO_FEE_PRODUCT_SKU,
        orderRefPrefix: config.ODOO_ORDER_REF_PREFIX,
        stockLocationId: config.ODOO_STOCK_LOCATION_ID,
        paymentMethods: config.ODOO_PAYMENT_METHODS,
      });
      return transport instanceof DryRunTransport && ids instanceof DryRunIdMap
        ? new DryRunTarget(adapter, transport, ids)
        : adapter;
    }
  }
}
