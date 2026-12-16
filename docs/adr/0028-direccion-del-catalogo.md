# ADR-0028. Dirección del catálogo: hoy web → Odoo, mañana Odoo → web

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Ahora mismo los productos, los precios y los productos nuevos se crean en WooCommerce y se pasan a Odoo, a mano o con plantillas. La idea es que Odoo sea la fuente de verdad, porque también vende en las tiendas físicas. Mientras tanto, conviene saber quién manda en cada dato, para no pisarse.

## Decisión propuesta: propiedad de cada dato por fase

| Dato | Fase 1 (hoy) | Fase 2 (Odoo maestro) |
|---|---|---|
| Alta de producto y SKU | Web → Odoo (manual o importación) | Odoo → web (borrador en la web, se publica a mano) |
| Precio de venta | Web, copiado a Odoo | Odoo → web (sin IVA en Odoo, con IVA en la web, ver [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md)) |
| Ofertas y precios temporales | Web | Web, porque son campañas de la tienda |
| Stock | Odoo → web ([ADR-0020](0020-sincronizacion-stock.md)) | Odoo → web |
| Fotos, descripciones, SEO | Web | Web |
| Impuesto del producto | Odoo | Odoo |

- En la fase 1, la app no sincroniza catálogo: solo **audita** con `scripts/sku-audit.ts` antes de cada carga y antes de cada campaña.
- La fase 2 es un ADR nuevo cuando se decida. Necesitará una sincronización de precios con un margen de seguridad (no tocar precios con ofertas activas) y una regla de conversión de IVA.

## Alcance

- **Dentro:** la tabla de propiedad y la auditoría periódica.
- **Fuera (hasta la fase 2):** sincronizar precios o productos automáticamente ([ADR-0010](0010-alcance-v1.md)).
- **Pendiente:** fecha de la fase 2 y quién mantiene el catálogo en cada fase.

## Relacionado

- [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md), [ADR-0010](0010-alcance-v1.md), [ADR-0019](0019-catalogo-y-productos-exentos.md), [ADR-0020](0020-sincronizacion-stock.md)
