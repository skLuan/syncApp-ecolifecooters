# Preguntas abiertas

Preguntas para el cliente y su contabilidad que condicionan la integración. **Cuando se responda una, anota la fecha y la respuesta aquí** y, si es una decisión de diseño, añádela a [DECISIONES.md](DECISIONES.md). Las preguntas de los tests están en [PLAN-PRUEBAS.md §9](PLAN-PRUEBAS.md#9-preguntas-abiertas); esta lista las agrupa y añade las que surgieron después (diciembre de 2026, pruebas manuales en Odoo).

## Cómo encaja hoy cada pieza (para responder con contexto)

En Odoo hay tres pasos distintos, y **solo el último toca la contabilidad**:

| Paso en Odoo | Qué significa | ¿Asientos contables? | ¿Reserva stock? |
|---|---|---|---|
| Presupuesto (`draft`) | Pedido sin compromiso | No | No |
| Pedido de venta confirmado (`sale`) | Venta cerrada; genera la entrega | **No** | Sí |
| Factura validada | Documento fiscal, con número correlativo | **Sí** | — |

Lo que hace hoy la app ([D11](DECISIONES.md#d11)):

- Pedido web *Procesando* o *Completado* → **pedido de venta confirmado**.
- Pedido web *Cancelado* (casi todos de ViaBill) → **pedido de venta cancelado**, sin factura.
- *Fallido*, *Pendiente* o *En espera* → no se sube.
- **La app no crea facturas** ([D10](DECISIONES.md#d10)). La referencia del pedido (`WEB-<nº>`) va en `client_order_ref` y pasa a la factura cuando contabilidad factura desde el pedido.

Entrar como presupuesto **no protege la contabilidad**, porque confirmar un pedido tampoco crea asientos. Lo que sí haría es dejar de reservar stock, que es lo que usa la sincronización de stock (`free_qty`). Por eso la propuesta es mantener D11: confirmado para lo cobrado, cancelado para lo cancelado, y que la factura sea un paso aparte (pregunta 1).

---

## Bloqueantes para salir a producción

### 1. ¿Quién emite la factura legal: WooCommerce u Odoo?

*Sin responder. Antes H15 / pregunta 8.*

- El plugin PDF de WooCommerce ya numera facturas en los pedidos *Completado*.
- En España las facturas de una serie deben ser **correlativas y sin huecos**. Odoo asigna el número al **validar** la factura, no al crearla, y no permite saltar números. Por eso no se puede usar el número del pedido web como número de factura: va en la referencia.
- Si facturan **los dos**, habría dos facturas por la misma venta ante la AEAT.

Opciones:

- **A. Factura Odoo.** Se desactiva la numeración del plugin de la web. Contabilidad factura desde el pedido de venta confirmado, a mano o en lote.
- **B. Factura la web.** Odoo solo registra la venta (pedido confirmado). Contabilidad decide cómo asienta las facturas de la web.
- Si es A, ¿se facturan automáticamente o las revisa contabilidad? Hoy queda fuera del alcance de la app.

### 2. Las facturas manuales de prueba

*Pendiente (2026-12-16).*

- Se crearon a mano tres facturas de pedidos de octubre (PW/56785, PW/56796, PW/56797) en el diario *Página web*.
- La app busca duplicados entre los **pedidos de venta**, no entre las facturas. Si luego se cargan esos pedidos con la app, entrarán otra vez como pedidos de venta, y al facturarlos habría dos facturas.
- ¿Se dejan en borrador y se borran al terminar las pruebas, o se excluyen esos pedidos de la carga?

### 3. IVA de los pedidos antiguos (D12 frente a D13)

*Pendiente del visto bueno formal de contabilidad.*

- Situación en `main`:
  - Odoo tiene el 21 % **no incluido** en los productos.
  - WooCommerce calcula el IVA desde el pedido 57352 (3 de diciembre de 2026).
  - [D13](DECISIONES.md#d13) está implementado y apagado. Se enciende con `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z`.
- Con D13 encendido, un pedido antiguo entra con base = cobrado ÷ 1,21, y el total cuadra al céntimo (comprobado a mano con 28,99 € y 788,99 €).
- ¿Contabilidad confirma D13? ¿Queda alguna configuración de Odoo en la que los productos vayan sin impuesto (D12)?

### 4. ¿Desde cuándo se cargan pedidos?

- Respondido el 2026-12-01: noviembre de 2026 entero como base.
- En diciembre se están cargando a mano pedidos de **octubre**. ¿Se amplía la carga a octubre? ¿Desde qué fecha exacta?

---

## No bloqueantes

### 5. Reembolsos (`refunded`)

¿Se cancela el pedido en Odoo, o contabilidad hace una factura rectificativa a mano? Depende de la pregunta 1. Propuesta para la v1: no tocar Odoo y dejar aviso en `sync_log`. *Sin responder.*

### 6. Filtrar por pasarela

Hoy la pasarela (Stripe, ViaBill, PayPal) va en la nota del pedido. ¿Contabilidad necesita filtrar o agrupar por pasarela para conciliar? Si sí, propuesta: etiquetas del pedido (`tag_ids`). *Sin responder.*

### 7. Pedidos *En espera* (transferencia) y *Pendiente* (Klarna)

- Hoy no se sincronizan: la app solo admite `processing`, `completed` y `cancelled`.
- Una transferencia pasa a *Procesando* cuando la tienda confirma el pago, y en ese momento entra sola.
- ¿Hace falta algo más, como verlos en Odoo antes de cobrarlos?

### 8. Pedidos *Fallido*

Respondido el 2026-12-01: no entran en Odoo. El cliente quiere un **informe** de por qué fallan (`viabill_status`). Pendiente para después de la salida a producción.

### 9. Datos de catálogo

*Ver JOURNAL 2026-12-04.*

- **Matrícula DGT** (ECO-W53063): está exenta en la web, pero lleva el 21 % en Odoo (H17). ¿Se le quita el impuesto en Odoo?
- **Batería 12V** (57338): faltan los SKU de sus 6 variaciones.
- Producto **56830** (*Smartgyro Rockway GT 2026*): ya no existe y aparece en 4 pedidos cancelados. ¿Se crea con SKU o no se cargan esos pedidos?
- **`CARGO`**: no existe en Odoo. ¿Se crea, o se confirma que la web nunca cobra cargos extra?

### 10. Precio del catálogo en pedidos manuales

No es una pregunta, sino un aviso para quien cargue pedidos a mano. Al elegir un producto, Odoo pone el precio **actual** de la tarifa, no el que pagó el cliente: las ofertas cambian. Hay que sustituirlo por lo cobrado (÷ 1,21 si el pedido es anterior al 3 de diciembre). La app ya envía siempre lo cobrado.
