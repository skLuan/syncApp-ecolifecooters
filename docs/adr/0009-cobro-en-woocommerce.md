# ADR-0009. El cobro se queda en WooCommerce

- **Estado:** Aceptada
- **Fecha:** 2026-10-22
- **Bloquea producción:** no
- **Origen:** D9 en el antiguo `docs/DECISIONES.md`

**Decisión.** A Odoo llega el pedido ya pagado. La pasarela (`stripe`, `viabill`…) y el ID de la transacción van en la nota del pedido, para la conciliación bancaria.

**Pendiente.** Mapear cada pasarela a un diario de Odoo cuando se automatice el registro de pagos. Añadir BBVA será solo una entrada más en ese mapeo.

## Alcance

- **Dentro:** El cobro ocurre en WooCommerce; pasarela e ID de transacción en la nota del pedido.
- **Fuera:** Registrar pagos en Odoo desde la integración (v1).
- **Pendiente:** Conciliación y diarios por pasarela: [ADR-0018](0018-conciliacion-y-pasarela.md).

## Relacionado

- [ADR-0002](0002-woocommerce-tienda-odoo-backoffice.md), [ADR-0018](0018-conciliacion-y-pasarela.md)
