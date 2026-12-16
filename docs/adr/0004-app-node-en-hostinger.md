# ADR-0004. App Node en Hostinger en lugar de plugin de WordPress

- **Estado:** Aceptada
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D4 en el antiguo `docs/DECISIONES.md`

**Contexto.** Las dos opciones eran viables en el hosting actual. Con un plugin, Action Scheduler (incluido en WooCommerce) ya da cola y reintentos. Pero hay otro cliente que podría necesitar una integración con Odoo o Zoho (aún sin confirmar), y la agencia contempla ofrecer "integración WooCommerce → ERP" como servicio.

**Decisión.** App Node independiente en un subdominio (`sync.ecolifescooters.com`). La diferencia de esfuerzo frente al plugin era pequeña, y la app no requiere instalar nada en la web del cliente, porque los webhooks de WooCommerce son nativos.

**Consecuencias.**
- La app se detiene tras inactividad: no puede haber trabajo en segundo plano. Todo se dispara por webhook o por cron (`/jobs/run`).
- Se necesita una base de datos propia (MySQL de hPanel).
- No depende del WordPress del cliente, que trae modificaciones heredadas de un desarrollador anterior.
- La nota inicial de la tarea en Notion ("Verificar ubicación de plugin") quedó obsoleta.

## Alcance

- **Dentro:** App Node en `sync.ecolifescooters.com` con BD MySQL propia; trabajo disparado solo por webhook o cron.
- **Fuera:** Plugin en el WordPress del cliente; procesos en segundo plano.
- **Pendiente:** Despliegue: ver [ADR-0014](0014-despliegue-github-actions.md).

## Relacionado

- [ADR-0003](0003-integracion-propia-sin-ipaas.md), [ADR-0007](0007-cola-mysql-sin-skip-locked.md), [ADR-0014](0014-despliegue-github-actions.md)
