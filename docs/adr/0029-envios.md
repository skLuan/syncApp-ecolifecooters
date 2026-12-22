# ADR-0029. Envíos y entregas

- **Estado:** Aceptada — v1 implementada (fase 2 pendiente)
- **Fecha:** 2026-12-21 (propuesta original: 2026-12-16)
- **Bloquea producción:** no

## Contexto

- Al confirmar el pedido, Odoo crea la **entrega** (`stock.picking`): en la ficha aparece *Entrega 1* y *Not Delivered*.
- El coste de envío llega como línea del producto de servicio `ENVIO`.
- Métodos de la web: `flat_rate` (31 pedidos) y `local_pickup` (17, recogida en la tienda de Cornellà).
- Hoy nadie le dice a WooCommerce que el pedido salió, y el cliente no recibe el seguimiento desde la web.

## Decisión

1. **Odoo gestiona la logística.** Almacén, entrega y validación al salir el paquete. Al validar la entrega, Odoo descuenta el stock, que la app devuelve a la web ([ADR-0020](0020-sincronizacion-stock.md)).
2. **Recogida en tienda (v1 implementada el 2026-12-21):**
   - `WooMapper` conserva `order.shippingMethod` (`id` y `title`) incluso cuando el coste de envío es `0 €` (sin añadir línea `ENVIO` en Odoo).
   - `OdooAdapter` detecta `local_pickup`, añade la etiqueta **`Recogida en tienda`** (`crm.tag #6` creada en vivo en `eco-volt.odoo.com`) combinada con la etiqueta de pasarela (ADR-0023) y escribe `Envío: RECOGIDA EN TIENDA — … (local_pickup)` en la nota del pedido para que almacén no lo envíe por paquetería.
   - En pedidos `flat_rate` u otros métodos, anota el método de envío en la nota sin añadir la etiqueta de recogida.
3. **Transportista:** se decide con el cliente. Odoo Online trae conectores nativos (por ejemplo, Sendcloud) que generan etiquetas y número de seguimiento. Sin conector, el seguimiento se escribe a mano en la entrega.
4. **Vuelta a la web (fase 2):** cuando la entrega se valida, Odoo avisa a la app con una regla de automatización *Enviar notificación webhook*, sin polling. La app marca el pedido como *Completado* en WooCommerce y añade el número de seguimiento a una nota de cliente, que dispara el email de WooCommerce.

## Alcance

- **Dentro (v1 — completado):** entrega creada al confirmar; `local_pickup` identificado con etiqueta *Recogida en tienda* y nota explícita en `sale.order`.
- **Fuera (v1):** transportista integrado; *Completado* automático en la web.
- **Pendiente (fase 2):** elegir transportista; comprobar el webhook de Odoo Online; endpoint nuevo `/webhooks/odoo` con firma.

## Relacionado

- [ADR-0020](0020-sincronizacion-stock.md), [ADR-0031](0031-flujo-venta-a-factura.md)
