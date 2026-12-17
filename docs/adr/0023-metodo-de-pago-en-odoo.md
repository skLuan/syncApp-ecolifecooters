# ADR-0023. Método de pago estructurado en el pedido de Odoo

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Hasta ahora la pasarela solo viajaba como **texto en la nota** del pedido de venta: `Pasarela: Tarjeta (stripe)` y `Transacción: …` (`src/targets/odoo/adapter.ts`). No se podía filtrar ni agrupar por ella, y la factura no la heredaba. Verificado por `fields_get` en Odoo 20.0+e (`eco-volt`):

- En `sale.order` (*Otra información → Facturación*), **Método de pago** es `preferred_payment_method_line_id` (`many2one` → `account.payment.method.line`, con dominio `payment_type = 'inbound'`). El mismo campo existe en `account.move`, por lo que la factura lo hereda.
- **Etiquetas** es `tag_ids` (`many2many` → `crm.tag`).

Pasarelas vistas en los datos (`payment_method` de WooCommerce): `stripe` (incluye Klarna dentro de Stripe, `stripe_klarna`), `viabill_official`, `ppcp-gateway` (PayPal) y `bacs` (transferencia). En el futuro, BBVA/Redsys ([ADR-0030](0030-pasarela-bbva-redsys.md)).

## Decisión

- Variable `ODOO_PAYMENT_METHODS` (JSON opcional `pasarela → nombre del método entrante`, ej. `{"stripe":"Stripe","viabill_official":"ViaBill","ppcp-gateway":"PayPal","bacs":"Transferencia bancaria"}`; vacío = desactivado).
- Al crear el `sale.order`, el adaptador busca `account.payment.method.line` por nombre (`=ilike` exacto) **filtrando `payment_type = 'inbound'`** para no confundirlo con métodos de pago salientes a proveedores, y cachea el ID en memoria (nunca cachea ausencias ni IDs negativos de dry-run).
- Si una pasarela no está en `ODOO_PAYMENT_METHODS`, falta el método en Odoo o Odoo devuelve un `PermanentError` (p. ej. permisos), el pedido entra igual sin `preferred_payment_method_line_id` y queda un aviso en `warnings`. Un error temporal (`RetryableError`) se reintenta.
- Además, el pedido lleva una **etiqueta** por pasarela en `tag_ids` (`crm.tag`): `stripe` → *Stripe*, `stripe_klarna` → *Klarna*, `viabill_official` → *ViaBill*, `ppcp-gateway` → *PayPal*, `bacs` → *Transferencia bancaria* (y para pasarelas futuras, el nombre configurado en `ODOO_PAYMENT_METHODS` o el ID técnico). Se busca sin distinguir mayúsculas y se crea si falta; un `PermanentError` solo genera aviso. Responde a la pregunta 6 de [ADR-0018](0018-conciliacion-y-pasarela.md).
- Klarna (`stripe_klarna`) hereda el método de pago de `stripe` si no tiene entrada propia en `ODOO_PAYMENT_METHODS` (es Stripe quien liquida), y lleva la etiqueta *Klarna* para distinguirla.
- La nota (`note`) se mantiene intacta porque lleva el ID de la transacción.

## Alcance

- **Dentro:** `preferred_payment_method_line_id` y `tag_ids` al crear el pedido de venta; validación de `ODOO_PAYMENT_METHODS` en `src/config.ts`; tests unitarios (`test/payment-method.test.ts` y `test/config.test.ts`).
- **Fuera:** registrar el cobro ([ADR-0024](0024-registro-del-cobro-y-comisiones.md)); crear automáticamente `account.payment.method.line` en Odoo (depende de los diarios de contabilidad).
- **Pendiente:** dar de alta en `eco-volt` las líneas de método de pago entrante que faltan (`Stripe`, `ViaBill`, `PayPal`; hoy existe `Transferencia bancaria`) y cargar `ODOO_PAYMENT_METHODS` en hPanel.

## Relacionado

- [ADR-0009](0009-cobro-en-woocommerce.md), [ADR-0018](0018-conciliacion-y-pasarela.md), [ADR-0024](0024-registro-del-cobro-y-comisiones.md), [ADR-0030](0030-pasarela-bbva-redsys.md)
