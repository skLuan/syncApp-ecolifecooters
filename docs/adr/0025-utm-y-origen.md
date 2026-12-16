# ADR-0025. Origen de la venta (UTM) en Odoo

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

WooCommerce guarda el origen de cada pedido en sus metas de *order attribution* (45 de 48 pedidos las tienen): `_wc_order_attribution_source_type`, `_utm_source`, `_utm_medium`, `_utm_campaign`, `_utm_content` y `_referrer`. Hoy el pedido de Odoo solo lleva `origin = "WooCommerce #N"` en *Documento de origen*. Los campos de *Seguimiento* (Campaña, Medio, Origen) quedan vacíos.

## Decisión propuesta

- El mapper lleva al modelo común un bloque `attribution { source, medium, campaign }`. El núcleo no sabe de dónde sale.
- El adaptador lo escribe en `source_id`, `medium_id` y `campaign_id` del pedido. Los busca por nombre en `utm.source`, `utm.medium` y `utm.campaign`, y los crea si no existen.
- Si no hay `utm_source`, usa `source_type` (`organic`, `referral`, `typein`…) como medio y el dominio de `referrer` como origen.
- *Documento de origen* sigue igual (`WooCommerce #N`).

## Alcance

- **Dentro:** UTM y origen en el pedido de venta. Odoo los hereda en la factura y en los informes de ventas.
- **Fuera:** enviar conversiones a Google Ads o Meta.
- **Pendiente:** limitar la longitud y normalizar mayúsculas, para no llenar Odoo de variantes (`google`, `Google`).

## Consecuencias

Los datos de atribución no son personales (salvo `user_agent`, que **no** se envía). Encaja con el RGPD.

## Relacionado

- [ADR-0032](0032-flujos-posteriores-crm.md)
