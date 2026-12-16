# ADR-0027. Modo pruebas (dry-run)

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Solo existe la base de **producción** de Odoo. Las pruebas se hacen con pedidos reales ([ADR-0016](0016-carga-historica.md)) y a mano, lo que obliga a borrar después. Hace falta poder ver qué haría la app **sin escribir nada**.

## Decisión propuesta

- Variable `SYNC_DRY_RUN=true`. En `src/container.ts`, el transporte de Odoo se envuelve en un `DryRunTransport` que:
  - deja pasar las lecturas (`search_read`, `read`, `search_count`, `fields_get`);
  - intercepta las escrituras (`create`, `write`, `unlink`, `action_*`, `message_post`): no las envía, devuelve IDs ficticios negativos y registra en `sync_log` el modelo, el método y los valores que **habría** enviado.
- En dry-run tampoco se escribe en WooCommerce: nada de `setOrderMeta` ni de stock.
- Los jobs en dry-run terminan en un estado propio (`dry_run`), para no marcarlos como hechos.
- La misma opción (`--dry-run`) en `replay-order` y en los scripts de reparación ([ADR-0026](0026-direcciones-de-contactos.md)).
- El núcleo no cambia: el modo vive en el transporte y en el container (regla 1 de `CLAUDE.md`).

## Alcance

- **Dentro:** ver el resultado completo de un pedido (cliente, líneas, precios, IVA estimado) sin crear nada.
- **Fuera:** un Odoo de pruebas (no existe); simular las respuestas de Odoo tras una escritura (en dry-run, el control de totales usa el cálculo local).
- **Pendiente:** una migración nueva si hace falta el estado `dry_run` en `sync_jobs`.

## Relacionado

- [ADR-0016](0016-carga-historica.md), [ADR-0026](0026-direcciones-de-contactos.md), [ADR-0031](0031-flujo-venta-a-factura.md)
