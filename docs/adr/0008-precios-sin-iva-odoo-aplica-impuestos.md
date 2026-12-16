# ADR-0008. Precios sin IVA; Odoo aplica los impuestos

- **Estado:** Aceptada (reafirmada el 2026-12-16)
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D8 en el antiguo `docs/DECISIONES.md`

> **Reafirmada el 2026-12-16.** En WooCommerce los precios se pusieron con IVA incluido por necesidad (el desglose no funcionaba), y el cliente quiere ver el IVA en Odoo, que también recoge las ventas de los demás puntos de venta. Por tanto, Odoo mantiene los precios sin IVA con el 21 % no incluido, y para los pedidos anteriores al 3 de diciembre se aplica [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md).

**Decisión.** `price_unit` = total de la línea sin IVA (con cupones aplicados) / cantidad. No se fija el impuesto de la línea: Odoo usa el del producto. Así no dependemos del nombre del campo de impuestos de `sale.order.line`, que ha cambiado entre versiones.

> **Reemplazada por [D12](0012-odoo-sin-iva-precio-cobrado.md) (2026-12-01).** Los 44 pedidos reales de noviembre tienen `total_tax = 0`: WooCommerce no calcula IVA y el total cobrado es la suma de las líneas. Con esta decisión, Odoo sumaría un 21 % de más. Pendiente de confirmar con contabilidad: [PLAN-PRUEBAS.md §9](../PLAN-PRUEBAS.md#9-preguntas-abiertas), pregunta 7.

> **Vigente de nuevo desde [D13](0013-base-sin-iva-pedidos-antiguos.md) (2026-12-04):** WooCommerce ya calcula el IVA y Odoo tiene el 21 % no incluido en todos los productos.

**Consecuencias.** Los impuestos en Odoo deben estar como **no incluidos en el precio**. Para detectar desajustes, después de crear cada pedido se compara `amount_total` con lo cobrado y se avisa si hay diferencia; no se bloquea el pedido.

## Alcance

- **Dentro:** Odoo con precios **sin IVA** y el 21 % *no incluido*; la integración envía la base y Odoo calcula el IVA. WooCommerce puede seguir mostrando precios con IVA incluido.
- **Fuera:** Fijar el impuesto en la línea desde la integración.
- **Pendiente:** Productos con IVA 0 después del corte (Canarias, exportación, B2B UE) y la Matrícula DGT: [ADR-0019](0019-catalogo-y-productos-exentos.md).

## Relacionado

- [ADR-0012](0012-odoo-sin-iva-precio-cobrado.md), [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md), [ADR-0019](0019-catalogo-y-productos-exentos.md)
