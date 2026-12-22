# Preguntas abiertas

Preguntas para el cliente y su contabilidad que condicionan la integración. **Cuando se responda una, anota la fecha y la respuesta aquí** y, si es una decisión de diseño, añádela a [DECISIONES.md](adr/README.md). Las preguntas de los tests están en [PLAN-PRUEBAS.md §9](PLAN-PRUEBAS.md#9-preguntas-abiertas); esta lista las agrupa y añade las que surgieron después (diciembre de 2026, pruebas manuales en Odoo).

## Cómo encaja hoy cada pieza (para responder con contexto)

En Odoo hay tres pasos distintos, y **solo el último toca la contabilidad**:

| Paso en Odoo | Qué significa | ¿Asientos contables? | ¿Reserva stock? |
|---|---|---|---|
| Presupuesto (`draft`) | Pedido sin compromiso | No | No |
| Pedido de venta confirmado (`sale`) | Venta cerrada; genera la entrega | **No** | Sí |
| Factura validada | Documento fiscal, con número correlativo | **Sí** | — |

Lo que hace hoy la app ([D11](adr/0011-pedidos-confirmados-y-cancelados.md)):

- Pedido web *Procesando* o *Completado* → **pedido de venta confirmado**.
- Pedido web *Cancelado* (casi todos de ViaBill) → **pedido de venta cancelado**, sin factura.
- *Fallido*, *Pendiente* o *En espera* → no se sube.
- **La app no crea facturas** ([D10](adr/0010-alcance-v1.md)). La referencia del pedido (`WEB-<nº>`) va en `client_order_ref` y pasa a la factura cuando contabilidad factura desde el pedido.

Entrar como presupuesto **no protege la contabilidad**, porque confirmar un pedido tampoco crea asientos. Lo que sí haría es dejar de reservar stock, que es lo que usa la sincronización de stock (`free_qty`). Por eso la propuesta es mantener D11: confirmado para lo cobrado, cancelado para lo cancelado, y que la factura sea un paso aparte (pregunta 1).

---

## Bloqueantes para salir a producción

### 1. ¿Quién emite la factura legal: WooCommerce u Odoo?

ADR: [ADR-0015](adr/0015-factura-legal.md).

*Sin responder (2026-12-16: esperando respuesta). Antes H15 / pregunta 8.*

- El plugin PDF de WooCommerce ya numera facturas en los pedidos *Completado*.
- En España las facturas de una serie deben ser **correlativas y sin huecos**. Odoo asigna el número al **validar** la factura, no al crearla, y no permite saltar números. Por eso no se puede usar el número del pedido web como número de factura: va en la referencia.
- Si facturan **los dos**, habría dos facturas por la misma venta ante la AEAT.

Opciones:

- **A. Factura Odoo.** Se desactiva la numeración del plugin de la web. Contabilidad factura desde el pedido de venta confirmado, a mano o en lote.
- **B. Factura la web.** Odoo solo registra la venta (pedido confirmado). Contabilidad decide cómo asienta las facturas de la web.
- Si es A, ¿se facturan automáticamente o las revisa contabilidad? Hoy queda fuera del alcance de la app.

### 2. Las facturas manuales de prueba

ADR: [ADR-0016](adr/0016-carga-historica.md).

✅ **Resuelta (2026-12-16): se eliminaron al terminar las pruebas.** Todo lo que se cree a mano durante las pruebas se elimina después.

- Se crearon a mano tres facturas de pedidos de octubre (PW/56785, PW/56796, PW/56797) en el diario *Página web*.
- La app busca duplicados entre los **pedidos de venta**, no entre las facturas. Si luego se cargan esos pedidos con la app, entrarán otra vez como pedidos de venta, y al facturarlos habría dos facturas.
- ¿Se dejan en borrador y se borran al terminar las pruebas, o se excluyen esos pedidos de la carga?

### 3. IVA: precios sin IVA en Odoo y pedidos antiguos

ADR: [ADR-0008](adr/0008-precios-sin-iva-odoo-aplica-impuestos.md), [ADR-0013](adr/0013-base-sin-iva-pedidos-antiguos.md).

✅ **Conclusión (2026-12-16):** los precios de WooCommerce llevan IVA incluido por necesidad, y el cliente quiere ver el IVA en Odoo (que también recoge los demás puntos de venta). Así que en Odoo los precios van **sin IVA** y el 21 % *no incluido*, como ahora (ADR-0008), y el parche ÷ 1,21 es necesario para los pedidos anteriores al 3 de diciembre (ADR-0013, aceptado). D12 sigue reemplazada.

*Historial:*

El cliente prefiere "dejar D12" y describe este flujo: WooCommerce con precios **IVA incluido** y Odoo **sin IVA en el precio**, recalculando el 21 %, como hace hoy. Ojo: ese flujo es el de D13/D8, no el de D12 (D12 eran productos de Odoo sin impuesto). Con ese flujo:

- Pedidos **desde el 3 de diciembre de 2026**: WooCommerce ya desglosa el IVA (`total_tax > 0`) y el total de cada línea es la base. Entran bien sin parche.
- Pedidos **anteriores** (último sin impuestos: 57330, 30 de noviembre): el total incluye IVA pero no viene desglosado. **El parche (÷ 1,21) sí hace falta**. Sin él, Odoo les suma otro 21 %.

Para probarlo: `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z` y `WOO_LEGACY_VAT_EXEMPT_SKUS=ECO-W53063`. Las diferencias de 1–6 € de las pruebas manuales no venían del IVA, sino del precio de oferta de cada momento (ver la pregunta 10).

- Situación en `main`:
  - Odoo tiene el 21 % **no incluido** en los productos.
  - WooCommerce calcula el IVA desde el pedido 57352 (3 de diciembre de 2026).
  - [D13](adr/0013-base-sin-iva-pedidos-antiguos.md) está implementado y apagado. Se enciende con `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z`.
- Con D13 encendido, un pedido antiguo entra con base = cobrado ÷ 1,21, y el total cuadra al céntimo (comprobado a mano con 28,99 € y 788,99 €).
- ¿Contabilidad confirma D13? ¿Queda alguna configuración de Odoo en la que los productos vayan sin impuesto (D12)?

### 4. ¿Desde cuándo se cargan pedidos?

ADR: [ADR-0016](adr/0016-carga-historica.md).

✅ **Resuelta (2026-12-16): desde el 1 de noviembre de 2026.** Octubre se usó para pruebas manuales, sin tocar noviembre. Se puede cargar también octubre si la carga funciona bien. Todo lo pasado entra de momento **como pruebas**, con datos reales, para calibrar el sistema.

---

## No bloqueantes

### 5. Reembolsos (`refunded`)

ADR: [ADR-0017](adr/0017-reembolsos.md).

¿Se cancela el pedido en Odoo, o contabilidad hace una factura rectificativa a mano? Depende de la pregunta 1. Propuesta para la v1: no tocar Odoo y dejar aviso en `sync_log`. *Esperando respuesta (2026-12-16).*

### 6. Filtrar por pasarela

ADR: [ADR-0018](adr/0018-conciliacion-y-pasarela.md).

Hoy la pasarela (Stripe, ViaBill, PayPal) va en la nota del pedido. ¿Contabilidad necesita filtrar o agrupar por pasarela para conciliar? Si sí, propuesta: etiquetas del pedido (`tag_ids`). *Esperando respuesta (2026-12-16).*

**Duda del equipo (2026-12-16):** ¿conectar Stripe a Odoo permite verificar esos pagos automáticamente? En principio no:

- El *proveedor de pago* Stripe de Odoo sirve para cobros que inicia Odoo (tienda o portal de facturas), no para cobros hechos en WooCommerce.
- Para conciliar lo cobrado en la web, lo habitual es la **sincronización bancaria** de Odoo: Stripe ingresa liquidaciones agrupadas y ya sin comisiones, que se concilian con las facturas.
- Hay que confirmarlo con contabilidad o con el partner de Odoo. Depende de la pregunta 1.

### 7. Pedidos *En espera* (transferencia) y *Pendiente* (Klarna)

ADR: [ADR-0011](adr/0011-pedidos-confirmados-y-cancelados.md).

- Hoy no se sincronizan: la app solo admite `processing`, `completed` y `cancelled`.
- Una transferencia pasa a *Procesando* cuando la tienda confirma el pago, y en ese momento entra sola.
- ¿Hace falta algo más, como verlos en Odoo antes de cobrarlos?

### 8. Pedidos *Fallido*

ADR: [ADR-0022](adr/0022-informe-pedidos-fallidos.md).

✅ **Implementado (2026-12-20):** no entran en Odoo; el informe de solo lectura sin PII está disponible en `scripts/failed-orders-report.ts` (desglose por pasarela, `viabill_status`, mes y semana en `text`/`md`/`csv`/`json`).

**Duda del equipo (2026-12-16):** ¿hace falta entrar en ViaBill para saber qué pasó? Para el informe básico, no: cada pedido ya trae `viabill_status` (`cancelled`, `rejected`, `pending`), y eso sale por la API de WooCommerce. El motivo concreto de un rechazo (scoring de crédito) solo lo tiene ViaBill, y es posible que no lo comparta por privacidad del cliente. El portal de comercio serviría para ver patrones o tasas de aprobación.

### 9. Datos de catálogo

ADR: [ADR-0019](adr/0019-catalogo-y-productos-exentos.md).

*Ver JOURNAL 2026-12-04.*

- ✅ **Matrícula DGT** (`ECO-W53063`): **resuelto en vivo en `eco-volt.odoo.com` (2026-12-19)** — `product.template #650` actualizado a `19,99 €` con `taxes_id = []` (0 % exento) y validado en `--dry-run` sobre pedidos reales `#57549` y `#57550` (cuadre exacto al céntimo).
- ✅ **Batería 12V** (57338): sus 6 variaciones ya tienen SKU y existen en Odoo (auditoría del 2026-12-16).
- Producto **56830** (*Smartgyro Rockway GT 2026*): en la web está en la papelera, con SKU `ECO-W56830`, pero **no existe en Odoo**. Sus 4 pedidos (56835, 56836, 56837 y 56841, todos cancelados) irían a `dead`. Hay que crear `ECO-W56830` en Odoo (activo; la app no busca productos archivados) o no cargar esos pedidos.
- ✅ **`CARGO`**: ya existe en Odoo (servicio *Cargos adicionales*).
- Nuevo: las 6 variaciones de **Batería 24V** (57345, en borrador en la web) siguen en `draft` (las nuevas baterías EcoLitio 24V–52V `ECOLITIO-*` ya existen activas en Odoo).
- ✅ **Etiquetas de pasarela (ADR-0023):** creadas en vivo en `eco-volt.odoo.com` (2026-12-19) en `crm.tag` (`#1 Stripe`, `#2 Klarna`, `#3 ViaBill`, `#4 PayPal`, `#5 Transferencia bancaria`). Pendiente de contabilidad añadir las líneas entrantes `Stripe`, `ViaBill` y `PayPal` en `account.payment.method.line` del diario `Banco` (actualmente solo figura `Transferencia bancaria`).
- Con la auditoría del 2026-12-16 / 2026-12-19, **0 de 1051 productos publicados irían a `dead`**.

### 10. Precio del catálogo en pedidos manuales

ADR: [ADR-0016](adr/0016-carga-historica.md).

No es una pregunta, sino un aviso para quien cargue pedidos a mano. Al elegir un producto, Odoo pone el precio **actual** de la tarifa, no el que pagó el cliente: las ofertas cambian. Hay que sustituirlo por lo cobrado (÷ 1,21 si el pedido es anterior al 3 de diciembre). La app ya envía siempre lo cobrado.

### 11. Preguntas nuevas del flujo de venta (2026-12-16)

ADR: [ADR-0031](adr/0031-flujo-venta-a-factura.md) y los ADR 0023–0032.

- **Política de facturación** de los productos en Odoo: ¿*Cantidades pedidas* o *Cantidades entregadas*? Para facturar al confirmar hace falta la primera.
- **Diarios por pasarela** (cuentas puente Stripe, ViaBill, PayPal, Redsys) y **modelos de conciliación** para las comisiones: ¿los crea contabilidad? ([ADR-0024](adr/0024-registro-del-cobro-y-comisiones.md)).
- **Métodos de pago** de Odoo que se usarán para cada pasarela ([ADR-0023](adr/0023-metodo-de-pago-en-odoo.md)).
- **Consentimiento de marketing:** ¿el checkout de la web tiene una casilla para recibir comunicaciones comerciales? Sin ella no se puede meter a los clientes en listas ([ADR-0032](adr/0032-flujos-posteriores-crm.md)).
- **Apps de Odoo contratadas:** ¿Marketing por email, Automatización de marketing, Sendcloud u otro conector de transportista? ([ADR-0029](adr/0029-envios.md), [ADR-0032](adr/0032-flujos-posteriores-crm.md)).
- **Transportista** para los envíos ([ADR-0029](adr/0029-envios.md)). ✅ *Recogida en tienda (`local_pickup`) ya implementada en v1 (2026-12-21): etiqueta `Recogida en tienda` (`crm.tag #6` en Odoo) + aviso explícito en la nota del pedido.*
- **BBVA/Redsys:** tasas del TPV virtual, cuota y si incluye Bizum; ¿Stripe se mantiene? ([ADR-0030](adr/0030-pasarela-bbva-redsys.md)).
- **Diario y comercial por defecto** de los pedidos web (hoy salen con el diario *Página web* y con *Nicolas*).
