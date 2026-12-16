# ADR-0025. Origen de la venta (UTM) en Odoo

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

WooCommerce guarda el origen de cada pedido en sus metas de *order attribution* (45 de 48 pedidos las tienen): `_wc_order_attribution_source_type`, `_wc_order_attribution_utm_source`, `…_utm_medium`, `…_utm_campaign`, `…_utm_content` y `…_referrer`. Hasta ahora el pedido de Odoo solo llevaba `origin = "WooCommerce #N"` en *Documento de origen*, y los campos de *Seguimiento* (Campaña, Medio, Origen) quedaban vacíos.

Valores reales en los fixtures de noviembre: `organic` + `google` + `organic`, `utm` + `chatgpt.com` sin medio, y `typein` + `(direct)`.

## Decisión

- El mapper de WooCommerce lleva al modelo común un bloque opcional `attribution { source, medium, campaign }`. El núcleo no sabe de dónde sale.
  - **Origen:** `utm_source`; si falta, el dominio de `referrer` sin `www.`.
  - **Medio:** `utm_medium`; si falta, según `source_type`: `organic` y `referral` se quedan igual, `typein` → `direct`, `admin` → `admin` y `mobile_app` → `app`. `utm` y `unknown` no dan medio.
  - **Campaña:** `utm_campaign`.
  - **Normalización:** minúsculas, espacios colapsados y 64 caracteres como máximo. Se descartan los valores de relleno: `(direct)`, `(none)`, `(not set)`, `(admin)` y `(unknown)`.
- El adaptador de Odoo los escribe en `source_id`, `medium_id` y `campaign_id` del `sale.order`, **solo al crearlo**:
  - Busca cada valor por nombre en `utm.source`, `utm.medium` y `utm.campaign`, con `=ilike` exacto (`%` y `_` escapados) y `active_test: false`. Así reutiliza `Google` o un medio archivado en vez de crear `google [2]`.
  - Si no existe, lo crea. `utm.campaign` exige también `title`, según la doc de la base `eco-volt` (`/doc/utm.campaign.json`), y se le pone el mismo valor.
  - Los IDs se guardan en memoria mientras dura el proceso.
- Un `PermanentError` en UTM (por ejemplo, el usuario técnico no tiene permiso) **no** bloquea el pedido: se crea sin ese campo y queda un aviso en `sync_log`. Un `RetryableError` sí se reintenta, porque el pedido tampoco se podría crear.
- *Documento de origen* sigue igual (`WooCommerce #N`).

## Alcance

- **Dentro:** UTM y origen en el pedido de venta. Odoo los hereda en la factura y en los informes de ventas.
- **Fuera:**
  - enviar conversiones a Google Ads o Meta;
  - `utm_content`;
  - rellenar los pedidos que ya existen en Odoo, porque solo se escribe al crear.
- **Pendiente:** si contabilidad o marketing quieren agrupar valores (`chatgpt.com` → `chatgpt`), añadir una tabla de alias.

## Consecuencias

- Los datos de atribución no son personales. `user_agent` y `device_type` **no** se leen ni se envían. Encaja con el RGPD.
- Puede haber medios nuevos que Odoo no traía, como `organic` o `direct`. Se crean una vez y se reutilizan.
- Tests: `test/attribution.test.ts`.

## Relacionado

- [ADR-0032](0032-flujos-posteriores-crm.md)
