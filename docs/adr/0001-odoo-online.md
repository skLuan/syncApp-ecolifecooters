# ADR-0001. Seguir en Odoo Online; no migrar a Odoo.sh

- **Estado:** Aceptada
- **Fecha:** 2026-09-29
- **Bloquea producción:** no
- **Origen:** D1 en el antiguo `docs/DECISIONES.md`

**Contexto.** El cliente compró Odoo como SaaS, plan **Custom**, sin una configuración especial. En Odoo Online no se pueden instalar módulos de terceros ni código propio, así que los conectores WooCommerce de Odoo Apps (Webkul, Emipro, Cybrosys…) no sirven.

**Alternativas.**
- Migrar a **Odoo.sh**: permite módulos, pero es un hosting aparte con costo adicional, supone una migración con ventana de corte y obliga a mantener GitHub, ramas y módulos.
- Migrar a **on-premise** o al hosting de un partner: más control, pero requiere mantenimiento.

**Decisión.** Quedarse en Online. El plan Custom **incluye la API externa**, que es lo único que se necesita para integrar desde fuera.

**Consecuencias.** Toda la lógica vive fuera de Odoo. Solo tendría sentido revisarlo si apareciera un desarrollo que la API no permita.

## Alcance

- **Dentro:** Integrar desde fuera con la API externa de Odoo Online (plan Custom).
- **Fuera:** Módulos propios o de terceros dentro de Odoo; migrar a Odoo.sh u on-premise.
- **Pendiente:** Nada.

## Relacionado

- [ADR-0002](0002-woocommerce-tienda-odoo-backoffice.md), [ADR-0003](0003-integracion-propia-sin-ipaas.md), [ADR-0006](0006-odoo-json2-y-jsonrpc.md)
