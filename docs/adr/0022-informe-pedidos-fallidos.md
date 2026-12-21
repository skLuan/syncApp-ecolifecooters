# ADR-0022. Informe de pedidos fallidos y rechazos de ViaBill

- **Estado:** Aceptada (implementada)
- **Fecha:** 2026-12-20 (propuesta original: 2026-12-16)
- **Bloquea producción:** no

## Contexto

Los pedidos *Fallido* no entran en Odoo ([ADR-0011](0011-pedidos-confirmados-y-cancelados.md)). El cliente quiere saber **por qué fallan**: la mayoría de pedidos cancelados/fallidos de noviembre y diciembre provienen de ViaBill.

## Decisión

Se implementa un informe de solo lectura y estrictamente sin datos personales (RGPD):

- Módulo puro de cálculo y formateo en `src/reports/failed-orders.ts` (`text`, `md`, `csv`, `json`).
- Script CLI en `scripts/failed-orders-report.ts` (`npx tsx scripts/failed-orders-report.ts --from YYYY-MM-DD --to YYYY-MM-DD --format md`), apoyado en `wooClientFromEnv()` (`GET` solo lectura).
- Analiza recuentos, tasas e importes no cobrados por pasarela, por estado de ViaBill (`viabill_status`: `cancelled`, `rejected`, `pending`, `approved`, `sin_meta`) y por periodo mensual y semanal ISO (UTC), sin necesidad de acceder al panel de ViaBill.

## Alcance

- **Dentro:** recuentos, importes y tasas por estado de ViaBill, pasarela y periodo (mensual y semanal) sin PII.
- **Fuera:** el motivo concreto de cada rechazo (scoring de crédito interno de ViaBill). El portal de comercio sigue siendo la referencia para tasas internas de aprobación.
- **Pendiente:** automatización periódica si dirección solicita envío mensual programado.

## Relacionado

- [ADR-0011](0011-pedidos-confirmados-y-cancelados.md)
