# ADR-0010. Alcance v1 mínimo

- **Estado:** Aceptada; partes reemplazadas o detalladas en ADRs posteriores
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D10 en el antiguo `docs/DECISIONES.md`

**Dentro:** pedidos y clientes de WooCommerce a Odoo; stock de Odoo a WooCommerce, opcional.

**Fuera, y por qué:**

| Fuera de v1 | Motivo |
|---|---|
| Rehacer la tienda en Odoo | D2 |
| Sincronizar el catálogo completo (crear productos, fotos) | Mucho esfuerzo y poco impacto antes de Black Friday |
| Precios de Odoo a WooCommerce | Riesgo alto durante las ofertas de Black Friday |
| Facturas y pagos automáticos en Odoo | Corresponde al frente de contabilidad (conciliación bancaria) |
| ~~Cancelaciones~~ y reembolsos | Manuales en v1. **Cancelaciones: reemplazado por [D11](0011-pedidos-confirmados-y-cancelados.md)**; los reembolsos siguen siendo manuales |
| Pedidos históricos | Solo entran pedidos a partir de la activación |
| Multi-cliente, Zoho | D5 |

## Alcance

- **Dentro:** Pedidos y clientes de WooCommerce a Odoo; stock opcional ([ADR-0020](0020-sincronizacion-stock.md)).
- **Fuera:** Ver la tabla; cada punto tiene ya su ADR: facturas [ADR-0015](0015-factura-legal.md), reembolsos [ADR-0017](0017-reembolsos.md), pedidos históricos [ADR-0016](0016-carga-historica.md), cancelaciones [ADR-0011](0011-pedidos-confirmados-y-cancelados.md).
- **Pendiente:** Alertas por email: [ADR-0021](0021-alertas-y-estado.md).

## Relacionado

- [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), [ADR-0015](0015-factura-legal.md), [ADR-0016](0016-carga-historica.md), [ADR-0017](0017-reembolsos.md), [ADR-0020](0020-sincronizacion-stock.md), [ADR-0021](0021-alertas-y-estado.md)
