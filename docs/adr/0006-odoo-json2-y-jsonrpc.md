# ADR-0006. Soportar JSON-2 y JSON-RPC de Odoo

- **Estado:** Aceptada
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D6 en el antiguo `docs/DECISIONES.md`

**Contexto.** Aún no se conoce la versión de Odoo del cliente. Odoo 19 introdujo la API **JSON-2** (`/json/2/...`, con bearer). XML-RPC y JSON-RPC están en retirada.

**Decisión.** Una interfaz `OdooTransport` con dos implementaciones, elegida por `ODOO_API`. El adaptador siempre usa parámetros nombrados.

**Consecuencias.** El desarrollo no se bloquea por la versión. Cuando se confirme, basta con una variable de entorno.

## Alcance

- **Dentro:** Transportes JSON-2 y JSON-RPC con parámetros nombrados. Confirmado el 2026-12-04: Odoo 20.0+e, `ODOO_API=json2`.
- **Fuera:** XML-RPC.
- **Pendiente:** Nada.

## Relacionado

- [ADR-0001](0001-odoo-online.md)
