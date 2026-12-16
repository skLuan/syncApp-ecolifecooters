# ADR-0005. Núcleo + adaptadores, una instancia por cliente

- **Estado:** Aceptada
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D5 en el antiguo `docs/DECISIONES.md`

**Decisión.** `src/core/` define un modelo común y el contrato `TargetAdapter`, y no importa nada de WooCommerce ni de Odoo. Cada destino es un adaptador. Hoy hay una instancia por cliente, sin multi-cliente.

**Por qué no multi-cliente ya.** No hay un segundo cliente confirmado. La regla es no subir de fase en la [hoja de ruta](../ARQUITECTURA.md#hoja-de-ruta-de-escalabilidad) hasta que un cliente real la pague.

## Alcance

- **Dentro:** Núcleo con modelo común y contrato `TargetAdapter`; un adaptador por destino; una instancia por cliente.
- **Fuera:** Multi-cliente y adaptador Zoho hasta que haya un cliente que lo pague.
- **Pendiente:** Nada.

## Relacionado

- [ADR-0010](0010-alcance-v1.md)
