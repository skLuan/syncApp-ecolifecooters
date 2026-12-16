# ADR-0002. WooCommerce sigue siendo la tienda; Odoo es el backoffice

- **Estado:** Aceptada
- **Fecha:** 2026-10-22
- **Bloquea producción:** no
- **Origen:** D2 en el antiguo `docs/DECISIONES.md`

**Contexto.** El cliente quería "hacer todo desde Odoo". La web vende en **España** (no en Colombia, así que la DIAN no aplica), con **Stripe** y **ViaBill**, y se quiere pasar a una pasarela de **BBVA**.

**Análisis de pasarelas en Odoo Online:**

| Pasarela | ¿Disponible en Odoo Online? |
|---|---|
| Stripe | Sí, nativa |
| ViaBill (pago a plazos, danés) | No: no hay conector, y Online no admite módulos de terceros |
| BBVA (vía Redsys) | No: Redsys no es nativo en Odoo; los módulos que existen son de terceros |

**Decisión.** No rehacer la tienda en el eCommerce de Odoo. WooCommerce se queda como tienda y Odoo hace de backoffice (inventario, ventas, contabilidad).

**Consecuencias.** Hace falta una integración. A cambio: se conservan ViaBill, el SEO y el diseño actual, WooCommerce ya tiene plugins de Redsys y BBVA para el futuro, y no hay que hacer redirecciones 301 de toda la web.

## Alcance

- **Dentro:** WooCommerce como tienda y pasarela de cobro; Odoo como backoffice (inventario, ventas, contabilidad).
- **Fuera:** eCommerce de Odoo; redirecciones 301; cambiar de pasarela por la integración.
- **Pendiente:** Pasarela de BBVA (Redsys) en WooCommerce cuando el cliente la contrate.

## Relacionado

- [ADR-0001](0001-odoo-online.md), [ADR-0009](0009-cobro-en-woocommerce.md)
