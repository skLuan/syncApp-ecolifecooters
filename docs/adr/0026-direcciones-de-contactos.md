# ADR-0026. Completar direcciones de contactos existentes

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

`upsertPartner` busca el contacto por email. Si ya existe, **no lo toca**: es una regla a propósito, para no pisar lo que se edita en Odoo. Los contactos se importaron a Odoo sin calle, y por eso los pedidos salen con clientes sin dirección. Ya se completaron dos a mano (Cristian Morar y Hugo Sanchez).

## Decisión propuesta

1. **Rellenar huecos, nunca sobrescribir.** Al encontrar un contacto existente, la app lee `street`, `zip`, `city`, `country_id` y `phone`, y escribe **solo los que están vacíos** con los datos de facturación del pedido. Nada que ya tenga valor cambia.
2. **Reparación única.** El script `scripts/backfill-partner-addresses.ts` recorre los pedidos de WooCommerce desde una fecha y aplica la misma regla a los contactos de Odoo. Se ejecuta primero en **dry-run** ([ADR-0027](0027-modo-pruebas-dry-run.md)), que lista qué cambiaría sin escribir nada.
3. La dirección de entrega distinta sigue como ahora: contacto hijo de tipo *delivery*.

## Alcance

- **Dentro:** completar campos de dirección vacíos, tanto en la sincronización como en una reparación única.
- **Fuera:** fusionar contactos duplicados; cambiar una dirección que ya tiene valor (si el cliente se muda, se cambia a mano).
- **Pendiente:** confirmar con el cliente si NIF y empresa también se rellenan. Hoy ningún pedido trae NIF.

## Consecuencias

Los datos de clientes son personales (RGPD): el script no imprime direcciones, solo recuentos e IDs.

## Relacionado

- [ADR-0027](0027-modo-pruebas-dry-run.md)
