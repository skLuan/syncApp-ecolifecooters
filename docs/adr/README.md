# Decisiones de arquitectura (ADR)

Un archivo por decisión, con su **alcance** (qué entra, qué queda fuera y qué está pendiente). Se espejan en Notion, en la base de datos *ADRs* de la tarea *Instalar y configurar Node app integración*. La fuente de verdad es este repositorio.

**Reglas**
- Nueva decisión → nuevo archivo `NNNN-slug.md` con la plantilla de abajo, más una fila en esta tabla (y en Notion).
- Una decisión nunca se borra: se marca como **Reemplazada por ADR-X** y se crea la nueva.
- Estados: *Propuesta*, *Aceptada*, *Bloqueada (pregunta N)* (espera una respuesta de [PREGUNTAS-ABIERTAS.md](../PREGUNTAS-ABIERTAS.md)) y *Reemplazada por ADR-X*.
- Los ADR 0001–0013 vienen de D1–D13 del antiguo `docs/DECISIONES.md`, con el mismo número.

| ADR | Decisión | Estado | Bloquea producción | Fecha |
|---|---|---|---|---|
| [0001](0001-odoo-online.md) | Seguir en Odoo Online; no migrar a Odoo.sh | Aceptada | no | 2026-09-29 |
| [0002](0002-woocommerce-tienda-odoo-backoffice.md) | WooCommerce sigue siendo la tienda; Odoo es el backoffice | Aceptada | no | 2026-10-22 |
| [0003](0003-integracion-propia-sin-ipaas.md) | Integración propia por API; sin n8n ni Make | Aceptada | no | 2026-10-22 |
| [0004](0004-app-node-en-hostinger.md) | App Node en Hostinger en lugar de plugin de WordPress | Aceptada | no | 2026-11-10 |
| [0005](0005-nucleo-adaptadores.md) | Núcleo + adaptadores, una instancia por cliente | Aceptada | no | 2026-11-10 |
| [0006](0006-odoo-json2-y-jsonrpc.md) | Soportar JSON-2 y JSON-RPC de Odoo | Aceptada | no | 2026-11-10 |
| [0007](0007-cola-mysql-sin-skip-locked.md) | Cola en MySQL compatible con MariaDB, sin `SKIP LOCKED` | Aceptada | no | 2026-11-10 |
| [0008](0008-precios-sin-iva-odoo-aplica-impuestos.md) | Precios sin IVA; Odoo aplica los impuestos | Aceptada (reafirmada el 2026-12-16) | no | 2026-11-10 |
| [0009](0009-cobro-en-woocommerce.md) | El cobro se queda en WooCommerce | Aceptada | no | 2026-10-22 |
| [0010](0010-alcance-v1.md) | Alcance v1 mínimo | Aceptada; partes reemplazadas o detalladas en ADRs posteriores | no | 2026-11-10 |
| [0011](0011-pedidos-confirmados-y-cancelados.md) | Pedidos confirmados y también cancelados; prioridad Contabilidad | Aceptada | no | 2026-12-01 |
| [0012](0012-odoo-sin-iva-precio-cobrado.md) | Odoo sin IVA en los pedidos: se envía el precio cobrado tal cual | Reemplazada por ADR-0013 | no | 2026-12-01 |
| [0013](0013-base-sin-iva-pedidos-antiguos.md) | Pedidos anteriores a activar el IVA: la integración calcula la base (÷ 1,21) | Aceptada (2026-12-16); pendiente de probar en el Odoo real | sí | 2026-12-02 |
| [0014](0014-despliegue-github-actions.md) | Despliegue por GitHub Actions | Aceptada | no | 2026-12-16 |
| [0015](0015-factura-legal.md) | Quién emite la factura legal | Bloqueada (pregunta 1) | sí | 2026-12-16 |
| [0016](0016-carga-historica.md) | Carga histórica desde noviembre de 2026, como calibración | Aceptada | no | 2026-12-16 |
| [0017](0017-reembolsos.md) | Reembolsos | Propuesta (pregunta 5) | no | 2026-12-16 |
| [0018](0018-conciliacion-y-pasarela.md) | Conciliación de pagos y pasarela en Odoo | Propuesta (preguntas 6 y 7) | no | 2026-12-16 |
| [0019](0019-catalogo-y-productos-exentos.md) | Catálogo: productos que faltan y productos exentos de IVA | Propuesta | sí (H17) | 2026-12-16 |
| [0020](0020-sincronizacion-stock.md) | Sincronización de stock Odoo → WooCommerce | Propuesta (P1 · auditoría dry-run implementada) | no | 2026-12-21 |
| [0021](0021-alertas-y-estado.md) | Alertas y panel de estado | Aceptada (implementada) | no | 2026-12-20 |
| [0022](0022-informe-pedidos-fallidos.md) | Informe de pedidos fallidos y rechazos de ViaBill | Aceptada (implementada) | no | 2026-12-20 |
| [0023](0023-metodo-de-pago-en-odoo.md) | Método de pago estructurado en el pedido de Odoo | Aceptada (implementada) | no | 2026-12-16 |
| [0024](0024-registro-del-cobro-y-comisiones.md) | Registro del cobro y comisiones de Stripe | Propuesta | no | 2026-12-16 |
| [0025](0025-utm-y-origen.md) | Origen de la venta (UTM) en Odoo | Aceptada (implementada) | no | 2026-12-16 |
| [0026](0026-direcciones-de-contactos.md) | Completar direcciones de contactos existentes | Aceptada (implementada) | no | 2026-12-16 |
| [0027](0027-modo-pruebas-dry-run.md) | Modo pruebas (dry-run) | Aceptada (implementada) | no | 2026-12-16 |
| [0028](0028-direccion-del-catalogo.md) | Dirección del catálogo: hoy web → Odoo, mañana Odoo → web | Propuesta | no | 2026-12-16 |
| [0029](0029-envios.md) | Envíos y entregas | Aceptada (v1 implementada; fase 2 pendiente) | no | 2026-12-21 |
| [0030](0030-pasarela-bbva-redsys.md) | Pasarela de pago BBVA (Redsys) en WooCommerce | Propuesta | no | 2026-12-16 |
| [0031](0031-flujo-venta-a-factura.md) | Flujo completo: venta pagada → pedido → factura → cobro | Propuesta (depende de ADR-0015) | sí | 2026-12-16 |
| [0032](0032-flujos-posteriores-crm.md) | Flujos después de la venta: CRM y listas de clientes | Propuesta (post-producción) | no | 2026-12-16 |

El flujo completo de una venta (pedido → factura → cobro → entrega) y sus huecos están en [ADR-0031](0031-flujo-venta-a-factura.md).

## Plantilla

```markdown
# ADR-NNNN. Título

- **Estado:** Propuesta
- **Fecha:** AAAA-MM-DD
- **Bloquea producción:** no

## Contexto
## Decisión
## Alcance
- **Dentro:** …
- **Fuera:** …
- **Pendiente:** …
## Consecuencias
## Relacionado
```
