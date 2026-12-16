# ADR-0030. Pasarela de pago BBVA (Redsys) en WooCommerce

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

El banco del cliente es **BBVA**. Su TPV virtual funciona por **Redsys**. Se asume que cuesta menos por transacción que Stripe, aunque hay que confirmarlo con la oferta de BBVA: tasa, cuota mensual y si incluye Bizum. Se descartó el eCommerce de Odoo, entre otras cosas porque Redsys no es nativo ahí ([ADR-0002](0002-woocommerce-tienda-odoo-backoffice.md)). En WooCommerce existen plugins de Redsys.

## Decisión propuesta

- Instalar Redsys **en WooCommerce**, como una pasarela más. Puede convivir con Stripe, que se queda para Klarna y Apple/Google Pay, y con ViaBill.
- Para la integración solo cambia la configuración: nuevo método en la tabla de [ADR-0023](0023-metodo-de-pago-en-odoo.md) y nuevo diario puente en [ADR-0024](0024-registro-del-cobro-y-comisiones.md). El mapper ya trata `payment_method` como dato.
- Conciliación: Redsys liquida en la cuenta BBVA, que ya estaría en la sincronización bancaria de Odoo ([ADR-0018](0018-conciliacion-y-pasarela.md)).
- Antes de activarlo: pedidos de prueba en el entorno de pruebas de Redsys, y comprobar que el plugin guarda el ID de transacción en `transaction_id`.

## Alcance

- **Dentro:** plugin en WordPress (fuera de esta app); mapeo del método y del diario.
- **Fuera:** cambios en el código del núcleo.
- **Pendiente:** contrato y tasas de BBVA; elegir el plugin (oficial de Redsys o de terceros con soporte); decidir si Stripe se mantiene.

## Consecuencias

Es la primera vez que esta app pide un cambio **en el WordPress** del cliente. El cambio no es de la app, pero hay que coordinarlo con quien mantiene la web.

## Relacionado

- [ADR-0002](0002-woocommerce-tienda-odoo-backoffice.md), [ADR-0009](0009-cobro-en-woocommerce.md), [ADR-0018](0018-conciliacion-y-pasarela.md), [ADR-0023](0023-metodo-de-pago-en-odoo.md), [ADR-0024](0024-registro-del-cobro-y-comisiones.md)
