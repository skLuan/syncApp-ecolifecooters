# ADR-0018. Conciliación de pagos y pasarela en Odoo

- **Estado:** Propuesta (preguntas 6 y 7)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

- La pasarela (Stripe, ViaBill, PayPal) y el ID de la transacción van en la nota del pedido ([ADR-0009](0009-cobro-en-woocommerce.md)).
- Contabilidad tiene que cuadrar lo cobrado con el banco.
- El equipo preguntó si conectar Stripe a Odoo verificaría los pagos automáticamente.

## Decisión propuesta

- Si contabilidad necesita filtrar o agrupar por pasarela: **etiquetas del pedido** (`tag_ids`) desde la integración.
- Conciliación por **sincronización bancaria** de Odoo. El *proveedor de pago* Stripe de Odoo sirve para cobros que inicia Odoo, no para los de WooCommerce. Stripe liquida en bloques ya sin comisiones.

## Alcance

- **Dentro (propuesta):** etiquetas por pasarela.
- **Fuera:** registrar pagos en Odoo desde la app (v1).
- **Pendiente:** respuesta de contabilidad (preguntas 6 y 7). Confirmar con el partner de Odoo cómo concilia Stripe.

## Relacionado

- [ADR-0023](0023-metodo-de-pago-en-odoo.md) (método de pago y etiquetas), [ADR-0024](0024-registro-del-cobro-y-comisiones.md) (cobro y comisiones), [ADR-0009](0009-cobro-en-woocommerce.md), ADR-0015
