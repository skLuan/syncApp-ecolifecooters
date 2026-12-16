# ADR-0017. Reembolsos

- **Estado:** Propuesta (pregunta 5)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

WooCommerce marca los reembolsos como `refunded`. La app no sincroniza ese estado ([ADR-0011](0011-pedidos-confirmados-y-cancelados.md)).

## Decisión propuesta

En la v1, Odoo no se toca y el reembolso se registra a mano. La app deja un aviso en `sync_log` cuando llega un pedido reembolsado que ya existe en Odoo.

## Alcance

- **Dentro (propuesta):** aviso en `sync_log`.
- **Fuera:** cancelar o rectificar automáticamente en Odoo.
- **Pendiente:** respuesta del cliente. Depende de ADR-0015: si Odoo factura, el reembolso es una factura rectificativa.

## Relacionado

- [ADR-0010](0010-alcance-v1.md), [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), ADR-0015
