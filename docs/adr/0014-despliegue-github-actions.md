# ADR-0014. Despliegue por GitHub Actions

- **Estado:** Aceptada
- **Fecha:** 2026-12-16
- **Bloquea producción:** no

## Contexto

En Hostinger no se puede usar el despliegue por Git "normal" de la Node app. Hace falta desplegar desde GitHub Actions y no dejar llegar a producción un cambio que rompa los tests.

## Decisión

Flujo `.github/workflows/ci-deploy.yml`:
- **En cada push y pull request:** typecheck, lint, `npm test` y `npm run test:int` contra un MariaDB 10.11 que levanta el runner.
- **En `main`, solo si todo pasa:**
  1. `npm run build` y `npm prune --omit=dev` en el runner.
  2. `rsync` por SSH de `dist/`, `migrations/`, `node_modules/` y `package*.json`.
  3. `touch tmp/restart.txt`.
  4. Comprobación de `/health`, que tiene que devolver `"db":true`.
- Las variables de entorno de la app viven en hPanel; el flujo no las toca. Los secretos de acceso (`HOSTINGER_SSH_*`, `HOSTINGER_APP_DIR`, `HEALTH_URL`) están en GitHub, en el environment `production`.

## Alcance

- **Dentro:** tests como puerta de entrada; despliegue automático de `main`.
- **Fuera:** compilar o instalar en el servidor. En el SSH no interactivo de Hostinger, `npm` no está en el PATH (`bash: npm: command not found`, 2026-12-16), así que `node_modules` se sube ya instalado (ninguna dependencia es nativa).
- **Pendiente:** confirmar que `tmp/restart.txt` reinicia la app en Hostinger y que `HOSTINGER_APP_DIR` es la carpeta que sirve la Node app. Si no, reiniciar desde hPanel y ajustar el paso.

## Consecuencias

- Un fallo de tests bloquea el despliegue.
- Si cambia el sistema del servidor (otra arquitectura), habría que revisar si alguna dependencia pasa a ser nativa.

## Relacionado

- [ADR-0004](0004-app-node-en-hostinger.md), [DESPLIEGUE.md](../DESPLIEGUE.md#despliegue-por-github-actions)
