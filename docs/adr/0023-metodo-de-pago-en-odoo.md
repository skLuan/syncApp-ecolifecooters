# ADR-0023. Método de pago estructurado en el pedido de Odoo

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Hoy la pasarela solo viaja como **texto en la nota** del pedido de venta: `Pasarela: Tarjeta (stripe)` y `Transacción: …` (`src/targets/odoo/adapter.ts`). No se puede filtrar ni agrupar por ella, y la factura no la hereda. En Odoo 20, el pedido tiene en *Otra información → Facturación* el campo **Método de pago**, que pasa a la factura, y un campo de **Etiquetas**.

Pasarelas vistas en los datos (`payment_method` de WooCommerce): `stripe` (incluye Klarna dentro de Stripe, `stripe_klarna`), `viabill_official`, `ppcp-gateway` (PayPal) y `bacs` (transferencia). En el futuro, BBVA/Redsys ([ADR-0030](0030-pasarela-bbva-redsys.md)).

## Decisión propuesta

- Una tabla `pasarela de WooCommerce → método de pago de Odoo`, por configuración: variable `ODOO_PAYMENT_METHODS`, con JSON `{"stripe":"Stripe","viabill_official":"ViaBill",…}`. La app busca el método por nombre al arrancar. Si una pasarela no está en la tabla, el pedido entra igual, sin método, y la app deja un aviso: no es un error de datos.
- Además, una **etiqueta** por pasarela (`tag_ids`) para filtrar en la lista de pedidos. Responde a la pregunta 6 de [ADR-0018](0018-conciliacion-y-pasarela.md).
- La nota se mantiene, porque lleva el ID de la transacción.
- Klarna se registra como **Stripe** (es Stripe quien liquida), con la etiqueta *Klarna* para distinguirla.

## Alcance

- **Dentro:** método de pago y etiqueta en el pedido de venta. Hereda la factura si la hace Odoo ([ADR-0015](0015-factura-legal.md)).
- **Fuera:** registrar el cobro ([ADR-0024](0024-registro-del-cobro-y-comisiones.md)).
- **Pendiente:** crear en Odoo los métodos de pago y las etiquetas. Confirmar el nombre técnico del campo en Odoo 20 con un test de contrato.

## Relacionado

- [ADR-0009](0009-cobro-en-woocommerce.md), [ADR-0018](0018-conciliacion-y-pasarela.md), [ADR-0024](0024-registro-del-cobro-y-comisiones.md), [ADR-0030](0030-pasarela-bbva-redsys.md)
