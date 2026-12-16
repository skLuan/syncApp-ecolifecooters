# ADR-0024. Registro del cobro y comisiones de Stripe

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

El cliente paga en WooCommerce ([ADR-0009](0009-cobro-en-woocommerce.md)). En Odoo, el pedido llega sin cobro: en la ficha aparece *Payments 0*. Además, Stripe se queda una comisión: WooCommerce la guarda en las metas `_stripe_fee` y `_stripe_net`, y PayPal en `PayPal Transaction Fee`. Esa comisión no llega a Odoo. Al banco llega el neto, en **liquidaciones agrupadas** de varios pedidos, así que nunca hay un movimiento por pedido.

## Decisión propuesta

El modelo contable habitual de Odoo: **una cuenta puente (diario) por pasarela**.

1. **Pedido → factura.** Ver [ADR-0031](0031-flujo-venta-a-factura.md).
2. **Cobro.** Cuando la factura está validada, la app registra el pago (`account.payment.register`) en el diario de la pasarela (*Stripe*, *ViaBill*, *PayPal*, *Redsys*) por el **bruto** cobrado. La factura queda *Pagada* contra la cuenta puente.
3. **Liquidación.** La sincronización bancaria trae el ingreso neto de Stripe. Un **modelo de conciliación** casa el neto con los pagos de la cuenta puente y lleva la diferencia a *Comisiones bancarias*. Las comisiones aparecen solas al conciliar, sin que la app las envíe.
4. **Opcional:** la app copia `_stripe_fee` en la nota del pago, para que contabilidad pueda revisar.

Mientras [ADR-0015](0015-factura-legal.md) no esté decidido, la app **no** registra pagos: sin factura en Odoo no hay nada que pagar.

## Alcance

- **Dentro (propuesta):** registrar el pago bruto por pasarela tras la factura; comisiones mediante modelos de conciliación.
- **Fuera:** importar el histórico de liquidaciones de Stripe; conciliar automáticamente desde la app.
- **Pendiente:** [ADR-0015](0015-factura-legal.md) (opción A); diarios y cuentas puente en Odoo (contabilidad); saber si ViaBill liquida por pedido o agrupado.

## Relacionado

- [ADR-0009](0009-cobro-en-woocommerce.md), [ADR-0015](0015-factura-legal.md), [ADR-0018](0018-conciliacion-y-pasarela.md), [ADR-0023](0023-metodo-de-pago-en-odoo.md), [ADR-0031](0031-flujo-venta-a-factura.md)
