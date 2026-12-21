# ADR-0021. Alertas y panel de estado

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-20 (propuesta original: 2026-12-16)
- **Bloquea producción:** no

## Contexto

Anteriormente un job que moría solo dejaba un `ALERTA` en el log (`LogNotifier`, `src/core/notifier.ts`). `GET /status` y el reintento manual ya existen. La subtarea 10 de Notion pide alertas por email.

## Decisión

Se implementa `EmailNotifier` + `CompositeNotifier` en `src/core/notifier.ts` apoyado en un cliente SMTP ligero sin dependencias externas (`src/core/smtp.ts`, compatible con TLS implícito en puerto `465` —Hostinger— y `STARTTLS` en `587`, con `AUTH PLAIN` / `AUTH LOGIN` y timeout acotado).

- `createNotifier()` mantiene siempre `LogNotifier` y añade `EmailNotifier` cuando `ALERT_SMTP_HOST` y `ALERT_EMAIL_TO` están configurados en `src/config.ts`.
- Un error del servidor SMTP se registra en log pero nunca interrumpe el procesador de jobs.
- `JobProcessor` dispara alerta tanto al pasar un job a `dead` como cuando el destino devuelve un aviso `Total distinto: ...`.

## Alcance

- **Dentro:** email cuando un job pasa a `dead` y cuando el total no cuadra; variables en `src/config.ts`, `.env.example` y `docs/DESPLIEGUE.md`.
- **Fuera:** panel web propio; integraciones con Slack u otros.
- **Pendiente:** cargar en hPanel la cuenta de correo de alertas (`ALERT_SMTP_*`) y destinatarios (`ALERT_EMAIL_TO`).

## Relacionado

- [ADR-0004](0004-app-node-en-hostinger.md), [OPERACION.md](../OPERACION.md)
