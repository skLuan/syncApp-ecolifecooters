# ADR-0021. Alertas y panel de estado

- **Estado:** Propuesta (P1)
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

Hoy un job que muere solo deja un `ALERTA` en el log (`LogNotifier`, `src/core/notifier.ts`). `GET /status` y el reintento manual ya existen. La subtarea 10 de Notion pide alertas por email.

## Decisión propuesta

Un `EmailNotifier` con el SMTP del correo de Hostinger, elegido por configuración. Las variables nuevas van a `src/config.ts`, `.env.example` y `docs/DESPLIEGUE.md`.

## Alcance

- **Dentro:** email cuando un job pasa a `dead` y cuando el total no cuadra.
- **Fuera:** panel web propio; integraciones con Slack u otros.
- **Pendiente:** cuenta de correo para las alertas y destinatarios.

## Relacionado

- [ADR-0004](0004-app-node-en-hostinger.md), [OPERACION.md](../OPERACION.md)
