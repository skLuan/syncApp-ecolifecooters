# ADR-0003. Integración propia por API; sin n8n ni Make

- **Estado:** Aceptada
- **Fecha:** 2026-10-22
- **Bloquea producción:** no
- **Origen:** D3 en el antiguo `docs/DECISIONES.md`

**Contexto.** Se compararon tres caminos: plataformas iPaaS (n8n, Make, Zapier), un plugin de WordPress o un servicio propio. El hosting es Hostinger Business **compartido** (PHP y Node, sin VPS).

**Por qué no n8n ni Make.** n8n autoalojado necesita un VPS que no hay. n8n cloud y Make tienen costo recurrente por ejecución u operación. Además, el cliente no quiere gastos adicionales. Con lógica compleja (anti-duplicados, impuestos, varias pasarelas), los flujos visuales se vuelven difíciles de mantener y de probar.

**Decisión.** Un servicio propio contra la API externa de Odoo.

**Consecuencias.** Más trabajo inicial y mantenimiento propio (las APIs de Odoo cambian entre versiones). A cambio: cero costo de licencias, lógica a medida y código reutilizable.

## Alcance

- **Dentro:** Servicio propio contra la API de Odoo.
- **Fuera:** n8n, Make, Zapier o cualquier iPaaS con costo recurrente.
- **Pendiente:** Nada.

## Relacionado

- [ADR-0004](0004-app-node-en-hostinger.md)
