# ADR-0027. Modo pruebas (dry-run)

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Solo existe la base de **producción** de Odoo. Las pruebas se hacen con pedidos reales ([ADR-0016](0016-carga-historica.md)) y a mano, y después hay que borrarlas. Hace falta poder ver qué haría la app **sin escribir nada**.

## Decisión

Variable `SYNC_DRY_RUN=true`. El modo se arma en el container y en el registro de destinos (`src/targets/index.ts`), y el núcleo no sabe nada de él (regla 1 de `CLAUDE.md`).

- **Odoo:** `DryRunTransport` (`src/targets/odoo/dry-run.ts`) envuelve el transporte real.
  - Deja pasar las lecturas: `search_read`, `read`, `search`, `search_count`, `fields_get`, `name_search` y `read_group`.
  - **Intercepta cualquier otro método**: `create`, `write`, `unlink`, `action_*`, `message_post`… Se usa una lista blanca de lecturas, no una lista negra de escrituras: un método nuevo nunca se cuela.
  - `create` devuelve IDs negativos (-1, -2…).
  - `write`, `action_confirm` y `action_cancel` cambian un estado simulado, y `read` lo pone encima del real. Así el adaptador recorre el mismo camino que en producción: confirma, restaura la fecha, cancela y comprueba la cancelación.
- **id_map:** `DryRunIdMap` lee de la tabla y escribe en memoria. Sin esto, los IDs negativos llegarían a `id_map` y la ejecución real creería que el pedido ya existe.
- **Por pedido:** `DryRunTarget` vacía el estado simulado antes de cada pedido. Después devuelve en `UpsertResult.notes` una línea por escritura interceptada, la base imponible y el IVA de WooCommerce. El procesador las guarda en `sync_log` con nivel `info`. `notes` es un campo genérico del contrato, no específico del dry-run.
- **RGPD:** en las notas de `res.partner` se ocultan `email`, `phone`, `mobile`, `vat`, `street` y `street2`.
- **WooCommerce:** `DryRunWooClient` no escribe `_odoo_id` ni el stock: lo deja en `sync_log`. `ReadOnlyStateStore` lee el cursor de stock pero no lo mueve.
- **Cola:** los jobs terminan en `dry_run` (migración `002_sync_jobs_dry_run.sql`), no en `done`. Para que el modo real no los pierda por la deduplicación, un evento repetido vuelve a poner en cola un job en `dry_run`, con el payload nuevo. `POST /jobs/:id/retry` también lo acepta.
- **Control de totales:** no se hace. `amount_total` lo calcula Odoo con sus impuestos y no se puede simular. El adaptador salta la comparación cuando no hay importe.
- `/health` devuelve `dryRun`, y el arranque lo avisa en el log.

## Alcance

- **Dentro:**
  - ver el resultado completo de un pedido (cliente, líneas, precios, UTM, método/etiqueta de pago, transiciones y base imponible) sin crear nada;
  - scripts CLI seguros por defecto en `--dry-run` (exigen `--apply` para escribir): `scripts/replay-order.ts` (usa `DryRunTransport`, `DryRunIdMap` y `DryRunTarget`) y `scripts/backfill-partner-addresses.ts` (usa `DryRunTransport`).
- **Fuera:**
  - un Odoo de pruebas (no existe);
  - simular los cálculos de Odoo tras una escritura: impuestos, `amount_total`, numeración.
- **Pendiente:** ejecutar `scripts/replay-order.ts --dry-run` con 2–3 pedidos reales de noviembre contra `eco-volt` y revisar las notas con contabilidad.

## Consecuencias

- El modo se puede activar en producción sin riesgo para Odoo ni para la tienda. Los errores reales, como un SKU que falta, siguen terminando en `dead`.
- Las lecturas sí se hacen, así que el dry-run gasta peticiones de la API como el modo real.
- El adaptador nunca cachea IDs negativos (`< 0`) de dry-run en sus cachés internas (UTM, etiquetas, métodos de pago), para que cada pedido simulado empiece limpio.
- Tests: `test/dry-run.test.ts`, `test/replay-order.test.ts`, `test/partner-address.test.ts` y la cola en `test/integration/queue.int.test.ts`.

## Relacionado

- [ADR-0016](0016-carga-historica.md), [ADR-0026](0026-direcciones-de-contactos.md), [ADR-0031](0031-flujo-venta-a-factura.md)
