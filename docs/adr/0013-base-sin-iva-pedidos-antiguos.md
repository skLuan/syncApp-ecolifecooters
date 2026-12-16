# ADR-0013. Pedidos anteriores a activar el IVA: la integración calcula la base (÷ 1,21)

- **Estado:** Aceptada (2026-12-16); pendiente de probar en el Odoo real
- **Fecha:** 2026-12-02
- **Bloquea producción:** sí
- **Origen:** D13 en el antiguo `docs/DECISIONES.md`

> **Aceptada el 2026-12-16.** Con la respuesta del cliente sobre el IVA (ver [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md)), el parche es necesario para los pedidos anteriores al 3 de diciembre de 2026. Las diferencias de 1–6 € que salieron en las pruebas manuales venían del precio de oferta de cada momento, no del IVA.

**Estado.** Propuesta el 2026-12-02. **Implementada el 2026-12-04** (alternativa C) en `src/sources/woo/mapper.ts`, desactivada mientras `WOO_VAT_INCLUDED_UNTIL` esté vacía. Los puntos 1 y 2 de "Pendiente para aceptarla" se comprobaron por API (ver abajo).

**Contexto.**
- Se activa el IVA en WooCommerce: los pedidos nuevos traen `tax_lines` y `total_tax > 0`, y sus `total` de línea ya son la base. En Odoo, los productos vuelven a llevar el **21 % no incluido en el precio**; es decir, se vuelve a la premisa de [D8](0008-precios-sin-iva-odoo-aplica-impuestos.md) y deja de valer [D12](0012-odoo-sin-iva-precio-cobrado.md).
- Los pedidos de noviembre (anteriores a la activación) siguen con `total_tax = 0` y sin `tax_lines`, pero su total **ya incluye el IVA** (H12 en [PLAN-PRUEBAS.md](../PLAN-PRUEBAS.md)). Se van a cargar todos como base ([PLAN-PRUEBAS.md §9](../PLAN-PRUEBAS.md#9-preguntas-abiertas), pregunta 3).
- Si esos pedidos se envían tal cual, Odoo les suma el 21 % encima y entran **inflados un 21 %**.
- **Premisa:** si en Odoo los productos siguieran sin impuesto (D12), esta conversión **no haría falta** y sería un error aplicarla. D13 solo tiene sentido si D12 se revierte.

**Alternativas.**

| | A. Solo «sin impuestos» | B. Solo fecha de corte | C. Fecha de corte **y** sin impuestos |
|---|---|---|---|
| Regla | `total_tax = 0` y sin `tax_lines` → ÷ 1,21 | `date_created_gmt` < corte → ÷ 1,21 | Ambas condiciones a la vez |
| Complejidad | Baja | Baja | Baja (una variable más) |
| Riesgo | **Alto**: después de la activación hay pedidos legítimos con IVA 0 (Canarias, Ceuta y Melilla, exportación, B2B intracomunitario). Se les quitaría un 21 % que nunca se cobró | Medio: un pedido anterior al corte que alguien recalculó en el admin (ya con impuestos) se dividiría dos veces | Bajo: solo convierte pedidos antiguos que de verdad no desglosan el IVA |
| Caducidad | Nunca: la regla vive para siempre | Se puede retirar cuando acabe la carga | Se puede retirar cuando acabe la carga |

**Decisión propuesta: C.** En el mapper de WooCommerce, si `date_created_gmt` < `WOO_VAT_INCLUDED_UNTIL` **y** el pedido no trae impuestos (`total_tax = 0` y `tax_lines` vacío), cada importe se trata como precio con IVA incluido:
- Líneas de producto, envío y cargos: `totalExclTax = total / (1 + tasa)`; `totalTax = total − totalExclTax`.
- `order.total` **no cambia**: sigue siendo lo cobrado. Así el control de totales del adaptador (`amount_total` vs lo cobrado) valida la conversión en cada pedido.
- Variables nuevas: `WOO_VAT_INCLUDED_UNTIL` (fecha ISO en UTC; vacía = desactivado) y `WOO_LEGACY_VAT_RATE` (por defecto `0.21`).
- Se usa la fecha de **creación**, no la de proceso: un pedido de noviembre que cambia de estado en diciembre (webhook) o se reenvía con `replay-order` recibe el mismo trato.
- La regla vive en `src/sources/woo/` (es un detalle de cómo WooCommerce guardaba los precios); `src/core/` y el adaptador de Odoo no se enteran.

**Consecuencias.**
- **Redondeo:** la base se redondea a 2 decimales por línea (como el resto del modelo común), así que `base × 1,21` puede diferir 1 céntimo por línea de lo cobrado (ej. 100 € → 82,64 + 17,35 = 99,99), y más con cantidades > 1 (ver el aprendizaje de la fase 2). Las diferencias aparecerán como `Total distinto` en `sync_log` y el test de contrato K4 dirá si hay que subir la precisión de "Product Price".
- Repite en código una regla fiscal (el motivo por el que D12 la descartó), pero acotada a un rango de fechas cerrado y desactivable por configuración.
- Supone que todos los pedidos de antes del corte son a tipo general (21 %). Si hubo alguno a Canarias o fuera de la UE, se cuela con una base equivocada: revisar la lista con `scripts/woo-orders-report.ts` antes de la carga.
- **Abierto (fuera de D13):** los pedidos legítimos con IVA 0 **después** del corte. Si los productos de Odoo llevan el 21 %, Odoo se lo sumará. Necesitan posiciones fiscales en Odoo o una regla en la integración.
- Al aceptarse: marcar D12 como "Reemplazada por D13", añadir las variables a `src/config.ts`, `.env.example` y `docs/DESPLIEGUE.md`, y actualizar el mapeo en [ARQUITECTURA.md](../ARQUITECTURA.md#mapeo-woocommerce--odoo).

**Pendiente para aceptarla** (estado al 2026-12-04).
1. ✅ En Odoo los productos llevan el 21 % **no incluido**: comprobado con `scripts/sku-audit.ts` (971 de 971 productos con *21% G*, `price_include = false`). Falta solo que contabilidad lo dé por bueno.
2. ✅ Activación del IVA en WooCommerce: entre el último pedido sin IVA (57330, 30-11-2026 19:55 UTC) y el primero con IVA (57352, 03-12-2026 00:36 UTC); no hubo pedidos entre medias. Valor recomendado: `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z`. Gracias a la doble condición, cualquier instante de ese intervalo da el mismo resultado.
3. ✅ Tests del mapper con los fixtures reales (`test/woo-real-orders.test.ts`, bloque D13), incluido `iva-incluido-cancelado` (pedido real con IVA). Pendiente: comprobar `amount_total` contra el Odoo real (fase 5, K4).

## Alcance

- **Dentro:** Pedidos creados antes de `WOO_VAT_INCLUDED_UNTIL` **y** sin impuestos: base = cobrado ÷ 1,21. Valores: `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z`, `WOO_LEGACY_VAT_EXEMPT_SKUS=ECO-W53063`.
- **Fuera:** Pedidos posteriores al corte (WooCommerce ya desglosa el IVA); pedidos a tipo distinto del 21 %.
- **Pendiente:** Activar las variables en Hostinger y comprobar `amount_total` contra Odoo (fase 5, K4).

## Relacionado

- [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md), [ADR-0012](0012-odoo-sin-iva-precio-cobrado.md), [ADR-0016](0016-carga-historica.md), [ADR-0019](0019-catalogo-y-productos-exentos.md)
