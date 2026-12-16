# ADR-0019. Catálogo: productos que faltan y productos exentos de IVA

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** sí (H17)

## Contexto

Auditoría del 2026-12-16 (`scripts/sku-audit.ts`): ningún producto publicado (0 de 1051) iría a `dead`, pero quedan casos sueltos:

- **Matrícula DGT** (ECO-W53063): exenta en WooCommerce (`tax_status = none`), con el 21 % en Odoo (H17). En pedidos antiguos, [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md) la excluye con `WOO_LEGACY_VAT_EXEMPT_SKUS`. En los nuevos, Odoo le suma un 21 % que no se cobró.
- **56830** (*Smartgyro Rockway GT 2026*): en la papelera de la web, con SKU `ECO-W56830`, y sin producto en Odoo. Sus 4 pedidos (56835, 56836, 56837 y 56841, todos cancelados) irían a `dead`.
- **Batería 24V** (57345): 6 variaciones en borrador que no existen en Odoo.
- Resuelto: Batería 12V (SKU puestos) y `CARGO` (ya existe en Odoo).

## Decisión propuesta

- Quitar el impuesto de la Matrícula DGT en Odoo, o crear una posición fiscal. Es la opción simple y no toca código.
- Crear `ECO-W56830` **activo** en Odoo (la app no busca productos archivados), o excluir esos 4 pedidos de la carga.
- Crear las variaciones de la Batería 24V en Odoo antes de publicarlas.
- Volver a pasar `scripts/sku-audit.ts` antes de cada carga y antes de Black Friday.

## Alcance

- **Dentro:** catálogo coherente en los dos lados, comprobado con la auditoría.
- **Fuera:** sincronizar el catálogo automáticamente ([ADR-0010](0010-alcance-v1.md)).
- **Pendiente:** las tres acciones de arriba, a cargo del cliente o del frente de inventario. Pedidos con IVA 0 legítimo (Canarias, exportación, B2B UE): posiciones fiscales en Odoo.

## Relacionado

- [ADR-0008](0008-precios-sin-iva-odoo-aplica-impuestos.md), [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md), ADR-0016
