# ADR-0011. Pedidos confirmados y también cancelados; prioridad Contabilidad

- **Estado:** Aceptada
- **Fecha:** 2026-12-01
- **Bloquea producción:** no
- **Origen:** D11 en el antiguo `docs/DECISIONES.md`

**Contexto.** El cliente quiere priorizar Odoo con el módulo de **Contabilidad**. Con **ViaBill** (financiación a plazos) muchos pedidos pasan de *Pendiente de pago* a *Cancelado* sin llegar a *Procesando*; por ejemplo, el pedido #57330 o un mismo cliente con tres intentos cancelados antes del que se pagó. El cliente quiere verlos todos en Odoo. Además, los pedidos deben entrar como **pedido de venta**, no como presupuesto.

**Decisión.**
- `ODOO_CONFIRM_ORDERS=true` y `SYNC_ORDER_STATUSES=processing,completed,cancelled`.
- El mapper traduce el estado de WooCommerce a un estado común (`confirmed` | `cancelled`). El núcleo y el adaptador no conocen los estados de WooCommerce.
- `upsertOrder` pasa de "crear o salir" a "crear si falta **y llevar al estado pedido**":
  - Un pedido nuevo cancelado se crea y se cancela **sin confirmarlo** (no reserva stock).
  - Un pedido existente en `draft` o `sale` que llega cancelado se cancela con `context.disable_cancel_warning`, y se relee el estado para comprobarlo.
  - `cancel → sale` **nunca** es automático: un job viejo no puede reabrir un pedido cancelado; se deja un aviso.
  - Tras `action_confirm`, se restaura `date_order` con la fecha de compra de WooCommerce.

**Consecuencias.** Corrige que un fallo entre crear y confirmar dejara el pedido como presupuesto para siempre. Odoo tendrá muchos pedidos cancelados (sin efecto contable ni de stock). Siguen abiertos: los pedidos *Fallido*, los reembolsos y la carga de los pedidos acumulados ([PLAN-PRUEBAS.md §9](../PLAN-PRUEBAS.md#9-preguntas-abiertas)). Plan de pruebas en [PLAN-PRUEBAS.md](../PLAN-PRUEBAS.md).

## Alcance

- **Dentro:** *Procesando* / *Completado* → pedido de venta confirmado; *Cancelado* → pedido de venta cancelado, sin confirmar.
- **Fuera:** *Fallido*, *Pendiente*, *En espera* y *Reembolsado* (no se sincronizan); facturas ([ADR-0015](0015-factura-legal.md)).
- **Pendiente:** Reembolsos ([ADR-0017](0017-reembolsos.md)) e informe de fallidos ([ADR-0022](0022-informe-pedidos-fallidos.md)).

## Relacionado

- [ADR-0010](0010-alcance-v1.md), [ADR-0015](0015-factura-legal.md), [ADR-0017](0017-reembolsos.md), [ADR-0022](0022-informe-pedidos-fallidos.md)
