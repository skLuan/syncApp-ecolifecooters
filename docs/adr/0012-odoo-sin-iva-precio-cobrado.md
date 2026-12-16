# ADR-0012. Odoo sin IVA en los pedidos: se envía el precio cobrado tal cual

- **Estado:** Reemplazada por ADR-0013
- **Fecha:** 2026-12-01
- **Bloquea producción:** no
- **Origen:** D12 en el antiguo `docs/DECISIONES.md`

> **Nota del 2026-12-16.** El cliente pidió "dejar D12", pero describió el flujo de D8 + D13: WooCommerce con IVA incluido y Odoo sin IVA, recalculando el 21 %. Como quiere ver el IVA desglosado en Odoo, D12 (productos de Odoo sin impuesto) sigue reemplazada.

**Contexto.** Los 44 pedidos reales de noviembre tienen `total_tax = 0`: WooCommerce no calcula ni desglosa el IVA, y el total cobrado es la suma de las líneas (H12 en [PLAN-PRUEBAS.md](../PLAN-PRUEBAS.md)). Con D8, Odoo habría sumado un 21 % de más a cada pedido.

**Alternativas.**
- Impuesto "21 % incluido en el precio" en Odoo: el total cuadra y Odoo desglosa el IVA, pero obliga a configurar bien cada producto en Odoo.
- Calcular la base (precio / 1,21) en la integración: problemas de redondeo, y repite en código una regla fiscal.

> **Reemplazada por [D13](0013-base-sin-iva-pedidos-antiguos.md) (2026-12-04).** Lo comprobado en los dos sistemas (lecturas por API): Odoo 20 tiene el impuesto *21% G* **no incluido** (`price_include = false`, compañía en `tax_excluded`) en los 971 productos que existen en WooCommerce y en `ENVIO`, y WooCommerce calcula el IVA desde el pedido 57352 (03-12-2026 00:36 UTC). Es decir, la configuración real es la de D8, no la de esta decisión.

**Decisión (del cliente).** Los productos en Odoo van **sin impuesto de venta**. La integración envía `price_unit` = lo cobrado / cantidad, sin impuesto de línea (como ya hacía). Así, `amount_total` = lo cobrado, sin ningún paso extra.

**Consecuencias.**
- No hace falta cambiar código. El control de totales avisa si algún producto de Odoo conserva un impuesto (`Total distinto` en `sync_log`).
- **Para contabilidad:** Odoo no registrará el IVA incluido en esos importes como impuesto. Si los precios de la web incluyen IVA, la cuota repercutida no aparecerá desglosada en las ventas de Odoo y habrá que tratarla aparte (declaraciones de IVA, facturas). Revisarlo junto con la pregunta 8 (quién emite la factura legal). Si se pasa a "IVA incluido en el precio" en Odoo, la integración sigue sirviendo igual: solo cambia la configuración de los productos.

## Alcance

- **Dentro:** —
- **Fuera:** —
- **Pendiente:** —

## Relacionado

- [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md), [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md)
