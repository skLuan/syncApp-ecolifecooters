# ADR-0020. Sincronización de stock Odoo → WooCommerce

- **Estado:** Propuesta (P1 · auditoría dry-run implementada el 2026-12-21)
- **Fecha:** 2026-12-21 (propuesta original: 2026-12-16)
- **Bloquea producción:** no

## Contexto

El código de sincronización ya existe (`src/jobs/stock-sync.ts`, `STOCK_SYNC_ENABLED`). Usa `free_qty`, que solo es fiable si los pedidos se **confirman** en Odoo ([ADR-0011](0011-pedidos-confirmados-y-cancelados.md)).

En la auditoría en vivo de `eco-volt.odoo.com` del 2026-12-21 se identificaron **5 ubicaciones internas** bajo el almacén `WH` (*Eco Brain Mobility1*):

- `#6` `WH/Stock` (ubicación raíz del almacén)
- `#13` `WH/Stock/Tienda Física`
- `#14` `WH/Stock/Taller y Reparaciones`
- `#15` `WH/Stock/Almacén Baterías EcoLitio`
- `#16` `WH/Stock/Garantías y RMA`

Dejar `ODOO_STOCK_LOCATION_ID` vacío (o apuntando a `#6` con `child_of`) incluiría unidades de *Taller y Reparaciones* (`#14`) y *Garantías y RMA* (`#16`) en el stock vendible si se almacenan allí unidades no vendibles.

Además, la auditoría en vivo (`scripts/stock-audit.ts --odoo-only`) confirmó que existen **`1.125` SKUs activos** (`1.124` marcados como almacenables `is_storable=true`), pero **todos tienen actualmente `free_qty = 0` (`0` quants registrados en las 5 ubicaciones)**. Activar `STOCK_SYNC_ENABLED=true` antes de cargar inventario inicial dejaría la tienda sin stock al primer movimiento.

## Decisión propuesta

1. Mantener `STOCK_SYNC_ENABLED=false` hasta que el frente de inventario valide el inventario real y confirme la ubicación exacta (`ODOO_STOCK_LOCATION_ID`).
2. Usar la herramienta de auditoría de solo lectura **`scripts/stock-audit.ts`** (`src/reports/stock-audit.ts`, implementada el 2026-12-21) para inspeccionar ubicaciones, detectar `free_qty < 0` y cruzar `free_qty` contra WooCommerce en modo dry-run antes de encender el cron.

## Alcance

- **Dentro:** stock de Odoo a WooCommerce por SKU en `/jobs/run`; auditoría de solo lectura por ubicación (`scripts/stock-audit.ts`) en `text`/`md`/`csv`/`json`.
- **Fuera:** precios y catálogo ([ADR-0010](0010-alcance-v1.md)).
- **Pendiente:** validación final del inventario y confirmación de `ODOO_STOCK_LOCATION_ID` (separar stock vendible de *Taller* / *RMA*).

## Relacionado

- [ADR-0010](0010-alcance-v1.md), [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), [OPERACION.md](../OPERACION.md#stock)
