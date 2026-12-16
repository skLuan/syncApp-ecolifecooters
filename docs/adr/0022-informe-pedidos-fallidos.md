# ADR-0022. Informe de pedidos fallidos y rechazos de ViaBill

- **Estado:** Propuesta (post-producción)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Los pedidos *Fallido* no entran en Odoo ([ADR-0011](0011-pedidos-confirmados-y-cancelados.md)). El cliente quiere saber **por qué fallan**: 40 de los 48 pedidos de noviembre y diciembre son de ViaBill y están cancelados.

## Decisión propuesta

Un informe aparte, solo de lectura y sin datos personales, a partir de `viabill_status` (`cancelled`, `rejected`, `pending`), que llega por la API de WooCommerce. Se puede basar en `scripts/woo-orders-report.ts`. No hace falta entrar en ViaBill.

## Alcance

- **Dentro:** recuentos y tasas por estado de ViaBill, pasarela y periodo.
- **Fuera:** el motivo concreto de cada rechazo. Ese dato lo tiene ViaBill (scoring de crédito) y es posible que no lo comparta. El portal de comercio sirve para ver patrones.
- **Pendiente:** después de la salida a producción.

## Relacionado

- [ADR-0011](0011-pedidos-confirmados-y-cancelados.md)
