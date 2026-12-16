# ADR-0007. Cola en MySQL compatible con MariaDB, sin `SKIP LOCKED`

- **Estado:** Aceptada
- **Fecha:** 2026-11-10
- **Bloquea producción:** no
- **Origen:** D7 en el antiguo `docs/DECISIONES.md`

**Contexto.** Hostinger usa MariaDB, cuya versión exacta no controlamos, y no hay Redis.

**Decisión.** Reservar jobs con un `UPDATE … LIMIT` atómico marcado con un UUID y luego un `SELECT` por ese UUID. La reserva caduca a los 5 minutos. El `payload` se guarda en `LONGTEXT`, no en `JSON`.

**Consecuencias.** Funciona en cualquier MariaDB o MySQL. Se verificó con dos reservas simultáneas contra MariaDB 10.11. Para el volumen previsto (decenas o cientos de pedidos al día) es de sobra.

## Alcance

- **Dentro:** Cola, `id_map`, `sync_log` y `sync_state` en MySQL/MariaDB; reservas con `UPDATE … LIMIT` y UUID.
- **Fuera:** Redis, `SKIP LOCKED`, columnas `JSON`.
- **Pendiente:** Nada.

## Relacionado

- [ADR-0004](0004-app-node-en-hostinger.md)
