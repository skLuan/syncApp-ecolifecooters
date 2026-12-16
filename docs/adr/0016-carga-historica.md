# ADR-0016. Carga histórica desde noviembre de 2026, como calibración

- **Estado:** Aceptada
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

El cliente quiere tener en Odoo los pedidos anteriores a la salida a producción. En diciembre se crearon a mano pedidos de octubre para probar, sin tocar noviembre.

## Decisión

- Se cargan los pedidos desde el **1 de noviembre de 2026**, con `replay-order` (fase 6) y la regla de estados de [ADR-0011](0011-pedidos-confirmados-y-cancelados.md).
- Todo lo pasado entra **como prueba con datos reales**, para calibrar el sistema.
- Octubre se puede cargar también si la carga de noviembre sale bien.
- Lo que se cree a mano durante las pruebas **se elimina** al terminar. Las 3 facturas manuales de octubre se eliminaron el 2026-12-16.

## Alcance

- **Dentro:** pedidos de venta (confirmados y cancelados) desde el 1 de noviembre de 2026; antes del 3 de diciembre, con [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md).
- **Fuera:** facturas (ADR-0015); pedidos *Fallido*, *Pendiente* y *En espera*.
- **Pendiente:**
  - decidir si se carga octubre;
  - los 4 pedidos cancelados del producto 56830 (ADR-0019);
  - implementar `replay-order`.

## Consecuencias

- Los anti-duplicados (`id_map` y búsqueda por `client_order_ref`) hacen que repetir la carga sea seguro.
- Los pedidos creados **a mano** en Odoo no se detectan como duplicados: hay que borrarlos antes de la carga.

## Relacionado

- [ADR-0010](0010-alcance-v1.md), [ADR-0011](0011-pedidos-confirmados-y-cancelados.md), [ADR-0013](0013-base-sin-iva-pedidos-antiguos.md), ADR-0019
