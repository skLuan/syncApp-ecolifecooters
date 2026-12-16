# ADR-0031. Flujo completo: venta pagada → pedido → factura → cobro

- **Estado:** Propuesta (depende de ADR-0015)
- **Fecha:** 2026-12-16
- **Bloquea producción:** sí

## Contexto

El equipo describió el flujo "bonito" (compra aceptada) en 8 pasos. Este ADR lo contrasta con lo que hace la app y marca los huecos.

## Flujo propuesto

| # | Paso | Quién | Estado hoy |
|---|---|---|---|
| 1 | WooCommerce envía el webhook firmado a `/webhooks/woo` (no hace falta un endpoint `nuevaVenta`) | WooCommerce | ✅ Hecho |
| 2 | La app responde **200 al encolar**, no al crear en Odoo. Así WooCommerce no reintenta ni corta por timeout | App | ✅ Hecho |
| 3 | La app crea o completa el cliente ([ADR-0026](0026-direcciones-de-contactos.md)) y crea el **pedido de venta confirmado**, con `client_order_ref = WEB-<nº>`, método de pago ([ADR-0023](0023-metodo-de-pago-en-odoo.md)) y UTM ([ADR-0025](0025-utm-y-origen.md)) | App | ✅ Pedido · ❌ método, UTM y dirección |
| 4 | La app escribe `_odoo_id` en el pedido de WooCommerce | App | ✅ Hecho |
| 5 | **Factura:** la app la crea y la valida justo después de confirmar (`sale.advance.payment.inv` → `create_invoices` → `action_post`). No espera al banco, porque el cobro ya ocurrió en la pasarela | App | ❌ Depende de [ADR-0015](0015-factura-legal.md) |
| 6 | **Cobro:** la app registra el pago bruto en el diario de la pasarela; la factura queda *Pagada* | App | ❌ [ADR-0024](0024-registro-del-cobro-y-comisiones.md) |
| 7 | **Banco:** la sincronización bancaria trae las liquidaciones (Stripe/Klarna, ViaBill, PayPal, Redsys) y contabilidad concilia contra las cuentas puente, con las comisiones como gasto | Odoo + contabilidad | ❌ [ADR-0024](0024-registro-del-cobro-y-comisiones.md) |
| 8 | **Factura al cliente:** Odoo la envía por email y la app escribe el número en WooCommerce (`_odoo_invoice`) | Odoo + app | ❌ [ADR-0015](0015-factura-legal.md) |
| 9 | **Entrega:** Odoo valida la entrega, descuenta stock y la app lo devuelve a la web | Odoo + app | ⚠️ Stock apagado ([ADR-0020](0020-sincronizacion-stock.md)); seguimiento en [ADR-0029](0029-envios.md) |

## Respuestas a las dudas del flujo

- **¿Odoo crea la factura solo o la arranca la app?** Sin el eCommerce de Odoo no hay facturación automática nativa. Una regla de automatización con código podría hacerlo, pero sería lógica invisible y difícil de probar. **Propuesta: la arranca la app**, que ya es idempotente, reintenta y registra en `sync_log`.
  - Condición: los productos con política de facturación **"Cantidades pedidas"**. Con "Cantidades entregadas", no se puede facturar hasta validar la entrega.
- **¿Odoo "comprueba con el banco" antes de facturar?** No, y no hace falta. El cobro ya está capturado. El banco solo sirve para **conciliar** después, y no hay un movimiento por pedido sino liquidaciones agrupadas por pasarela, con comisiones descontadas. Klarna dentro de Stripe liquida con Stripe. ViaBill y PayPal liquidan aparte. Por eso hace falta una cuenta puente por pasarela ([ADR-0024](0024-registro-del-cobro-y-comisiones.md)), sea cual sea el banco de destino.
- **¿Qué número de factura recibe el cliente?** Hay dos opciones:
  - **A. Número de Odoo (recomendada).** Odoo emite la única factura legal, con la serie correlativa y la pestaña *Datos de la AEAT* de la localización española. Se apaga la numeración del plugin PDF de la web. La app escribe el número de Odoo en el pedido web, y el pedido de Odoo lleva `WEB-<nº>`. Los dos números conviven y se cruzan, pero solo hay **una** factura.
  - **B. Número de la web.** Odoo no factura y contabilidad tiene que asentar las facturas de la web por otro camino. Se pierde la ventaja de llevar la contabilidad en Odoo.
  - Lo que hay que evitar es que haya dos facturas legales por venta.

## Huecos encontrados

1. Método de pago, UTM y dirección del cliente no llegan estructurados ([ADR-0023](0023-metodo-de-pago-en-odoo.md), [ADR-0025](0025-utm-y-origen.md), [ADR-0026](0026-direcciones-de-contactos.md)).
2. Falta la decisión de la factura ([ADR-0015](0015-factura-legal.md)) y, con ella, el cobro y las comisiones ([ADR-0024](0024-registro-del-cobro-y-comisiones.md)).
3. Política de facturación de los productos: hay que comprobar que es *Cantidades pedidas*.
4. Diario y comercial por defecto: los pedidos manuales salen con el diario *Página web* y con *Nicolas* como comercial. La app debería fijar el diario de facturas web y el equipo *Ventas web* por configuración.
5. Posición fiscal: hoy se pone *España Península* por defecto. Canarias, Ceuta, Melilla, la UE y la exportación necesitan otra ([ADR-0019](0019-catalogo-y-productos-exentos.md)).
6. Cancelación **después** de facturar: la factura no se puede borrar, hace falta una rectificativa. Se trata con [ADR-0017](0017-reembolsos.md).
7. No hay camino de vuelta de Odoo a la web (entregado, seguimiento, factura) salvo la meta `_odoo_id` ([ADR-0029](0029-envios.md)).

## Alcance

- **Dentro (propuesta):** pasos 1–6 y 8, automáticos en la app, cuando se decida [ADR-0015](0015-factura-legal.md) = A.
- **Fuera:** la conciliación bancaria del paso 7, que es trabajo de contabilidad con modelos de conciliación.
- **Pendiente:** [ADR-0015](0015-factura-legal.md), y la política de facturación y los diarios en Odoo.

## Relacionado

- [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), [ADR-0015](0015-factura-legal.md), [ADR-0017](0017-reembolsos.md), [ADR-0023](0023-metodo-de-pago-en-odoo.md), [ADR-0024](0024-registro-del-cobro-y-comisiones.md), [ADR-0025](0025-utm-y-origen.md), [ADR-0026](0026-direcciones-de-contactos.md), [ADR-0029](0029-envios.md), [ADR-0032](0032-flujos-posteriores-crm.md)
