# ADR-0026. Completar direcciones de contactos existentes

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

`upsertPartner` buscaba el contacto por email y, si ya existía, **no lo tocaba** para no pisar datos editados en Odoo. Los contactos se importaron a Odoo sin calle, y por eso los pedidos salían con clientes sin dirección. Ya se completaron dos a mano (Cristian Morar y Hugo Sanchez).

## Decisión

1. **Rellenar huecos, nunca sobrescribir.** En `src/targets/odoo/partner-address.ts` y `OdooAdapter.upsertPartner`: al encontrar un contacto existente (tanto por búsqueda por email como cuando ya está en `id_map`), la app lee `street`, `street2`, `zip`, `city`, `country_id` y `phone`, y ejecuta `res.partner.write` **solo con los campos vacíos** que vengan rellenos en la facturación del pedido. `street2` solo se completa cuando `street` también estaba vacío, para no mezclar líneas de dos direcciones distintas. Nada que ya tenga valor cambia; si no falta nada, no hay escritura.
2. **Reparación única.** El script `scripts/backfill-partner-addresses.ts` recorre los pedidos de WooCommerce en un rango de fechas, agrupa por email (priorizando el pedido más reciente) y aplica la misma regla a los contactos existentes en Odoo (nunca crea contactos). Corre en **`--dry-run` por defecto** usando `DryRunTransport` ([ADR-0027](0027-modo-pruebas-dry-run.md)) y exige `--apply` para escribir de verdad.
3. La dirección de entrega distinta sigue igual: contacto hijo de tipo *delivery*.

## Alcance

- **Dentro:** completar campos de dirección vacíos en `OdooAdapter` y en `scripts/backfill-partner-addresses.ts`; tests en `test/partner-address.test.ts`.
- **Fuera:** fusionar contactos duplicados; cambiar una dirección que ya tiene valor (si el cliente se muda, se cambia a mano).
- **Pendiente:** confirmar con el cliente si NIF y empresa también se rellenan (hoy ningún pedido trae NIF); ejecutar `scripts/backfill-partner-addresses.ts --dry-run` y luego `--apply` contra `eco-volt` con las claves de producción.

## Consecuencias

- Los datos de clientes son personales (RGPD): `scripts/backfill-partner-addresses.ts` nunca imprime nombres, emails, teléfonos ni calles — solo IDs de contacto/pedido, nombres de campos completados y recuentos.
- En `SYNC_DRY_RUN=true`, `DryRunTransport` intercepta `res.partner.write` y oculta `street`, `street2` y `phone` como `«oculto»`.

## Relacionado

- [ADR-0027](0027-modo-pruebas-dry-run.md)
