# ADR-0032. Flujos después de la venta: CRM y listas de clientes

- **Estado:** Propuesta (post-producción)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Con la venta ya en Odoo se pueden disparar más cosas: segmentar a los clientes que compraron, pedir reseñas, ofrecer accesorios, mantenimiento o la matrícula DGT. Todo ello toca datos personales y comunicaciones comerciales.

## Decisión propuesta

- **Todo dentro de Odoo, sin código en la app.** La app solo deja los datos bien puestos: cliente, etiquetas de pasarela ([ADR-0023](0023-metodo-de-pago-en-odoo.md)), UTM ([ADR-0025](0025-utm-y-origen.md)) y la etiqueta de contacto *Cliente web*.
- Los flujos se montan en Odoo con reglas de automatización y, si está contratado, *Marketing por email* o *Automatización de marketing*:
  - Etiqueta *Cliente web* en el contacto al confirmar el primer pedido.
  - Lista de correo *Clientes* **solo si hubo consentimiento expreso**: hace falta que el checkout de la web tenga una casilla de marketing y que la app la envíe. Sin consentimiento, solo se pueden mandar comunicaciones de servicio (pedido, envío, factura). Es una regla del RGPD y la LSSI.
  - Seguimiento posventa (actividad para el comercial) en pedidos grandes, como los patinetes.
- **CRM:** no se crea una oportunidad por cada venta web, porque llenaría el CRM de oportunidades ganadas sin valor. Solo tendría sentido en ventas B2B o de flotas.

## Alcance

- **Dentro (propuesta):** etiqueta de contacto *Cliente web*; enviar el consentimiento de marketing si la web lo recoge.
- **Fuera:** campañas y automatizaciones de marketing (se configuran en Odoo); oportunidades de CRM automáticas.
- **Pendiente:** saber si el checkout recoge el consentimiento de marketing; qué apps de Odoo tiene contratadas el cliente.

## Relacionado

- [ADR-0023](0023-metodo-de-pago-en-odoo.md), [ADR-0025](0025-utm-y-origen.md), [ADR-0031](0031-flujo-venta-a-factura.md)
