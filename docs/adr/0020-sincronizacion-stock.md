# ADR-0020. Sincronización de stock Odoo → WooCommerce

- **Estado:** Propuesta (P1)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

El código ya existe (`src/jobs/stock-sync.ts`, `STOCK_SYNC_ENABLED`). Usa `free_qty`, que solo es fiable si los pedidos se **confirman** en Odoo ([ADR-0011](0011-pedidos-confirmados-y-cancelados.md)). En la spec de Notion era P1, y pasaba a P0 si el inventario de Odoo estaba validado antes de Black Friday.

## Decisión propuesta

Mantenerla apagada (`STOCK_SYNC_ENABLED=false`) hasta que el frente de inventario dé por bueno el stock de Odoo. Después, activarla con el cron.

## Alcance

- **Dentro:** stock de Odoo a WooCommerce por SKU, en el cron `/jobs/run`.
- **Fuera:** precios y catálogo ([ADR-0010](0010-alcance-v1.md)).
- **Pendiente:** validación del inventario; elegir la ubicación (`ODOO_STOCK_LOCATION_ID`).

## Relacionado

- [ADR-0010](0010-alcance-v1.md), [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), [OPERACION.md](../OPERACION.md#stock)
