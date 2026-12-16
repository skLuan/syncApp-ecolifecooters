# ADR-0015. Quién emite la factura legal

- **Estado:** Bloqueada (pregunta 1)
- **Fecha:** 2026-12-16
- **Bloquea producción:** sí

## Contexto

- La app crea **pedidos de venta**, no facturas ([ADR-0010](0010-alcance-v1.md)). Confirmar un pedido no genera asientos contables: solo los genera la factura validada.
- El plugin PDF de WooCommerce ya numera facturas en los pedidos *Completado*.
- En España las facturas de una serie deben ser **correlativas y sin huecos**. Odoo asigna el número al validar y no deja saltar números, así que el número del pedido web no puede ser el número de factura: va en la referencia (`WEB-<nº>` en `client_order_ref`).
- Si facturan los dos sistemas, habría dos facturas por venta ante la AEAT.

## Opciones

- **A. Factura Odoo.** Se desactiva la numeración del plugin de la web. Contabilidad factura desde el pedido confirmado, a mano o en lote.
- **B. Factura la web.** Odoo solo registra la venta; contabilidad decide cómo asienta las facturas de la web.

## Decisión

Pendiente del cliente y de contabilidad ([PREGUNTAS-ABIERTAS.md](../PREGUNTAS-ABIERTAS.md), pregunta 1).

**Recomendación del equipo técnico (2026-12-16): opción A.** Odoo ya tiene la localización española (pestaña *Datos de la AEAT*), la contabilidad vive allí y evita tener dos series. El flujo completo está en [ADR-0031](0031-flujo-venta-a-factura.md).

## Alcance

- **Dentro:** que la referencia `WEB-<nº>` llegue a la factura, sea cual sea la opción.
- **Fuera:** que la app cree o valide facturas (v1).
- **Pendiente:** la elección A/B. Si se elige A, ver si hace falta facturación automática.

## Relacionado

- [ADR-0009](0009-cobro-en-woocommerce.md), [ADR-0010](0010-alcance-v1.md), [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), ADR-0017, ADR-0018
