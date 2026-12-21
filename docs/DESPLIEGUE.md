# Despliegue y configuración

Orden recomendado: **Odoo → Hostinger → WooCommerce → prueba**. Cada paso corresponde a una subtarea de Notion.

---

## 1. Preparar Odoo (subtareas 1 y 2)

1. **Confirmar la versión de Odoo.** Define `ODOO_API`:
   - Odoo 19 o superior → `json2`
   - Odoo 18 o anterior → `jsonrpc`

   Si no está claro, prueba `json2`: un 404 en `/json/2/...` indica que hay que cambiar a `jsonrpc` (el error lo dice explícitamente).
2. **Usuario técnico** (ej. `integracion@ecolifescooters.com`) con permisos de Ventas, Contactos e Inventario (lectura de productos y stock).
3. **API key** de ese usuario: avatar → *Mi perfil / Preferencias* → *Seguridad de la cuenta* → *Nueva clave API*. Se muestra **una sola vez**: guárdala en el gestor de contraseñas, nunca en Notion ni en el repo.
4. **URL y base de datos.** En Odoo Online, la base suele ser el subdominio (`https://<base>.odoo.com`).
5. **SKU = Referencia interna** en cada producto y variante, idéntico al SKU de WooCommerce. Sin esto, el pedido no entra (pasa a `dead` con la lista de SKU que faltan).
6. **Productos de servicio:**
   - `ENVIO`: producto tipo servicio para los gastos de envío.
   - `CARGO`: solo si la web cobra cargos extra (*fees*).
   - Productos como la matrícula DGT o el taller: decidir si existen en Odoo.
7. **Impuestos ([D12](adr/0012-odoo-sin-iva-precio-cobrado.md)):** la app envía el precio **cobrado** (WooCommerce no desglosa IVA). Los productos en Odoo van **sin impuesto de venta**; si alguno lo conserva, el pedido entra con el total inflado y aparece `Total distinto` en `sync_log`. Si hay diferencias de céntimos con cantidades mayores que 1, sube la precisión decimal *Precio de producto* a 4.
8. **Métodos de pago entrantes ([ADR-0023](adr/0023-metodo-de-pago-en-odoo.md)):** si activas `ODOO_PAYMENT_METHODS`, crea las líneas de método de pago entrante (`account.payment.method.line` con `payment_type = 'inbound'`, ej. *Stripe*, *ViaBill*, *PayPal*, *Transferencia bancaria*) en los diarios de Odoo antes de poner la variable. Si falta alguno, el pedido entra igual con un aviso en `sync_log`.

## 2. Desplegar en Hostinger (subtarea 3)

1. Repo en GitHub (privado): `skLuan/syncApp-ecolifecooters`.
2. hPanel → **Websites → Add Website → Node.js Apps → Import Git Repository** → repo, rama `main`.
3. Build:

   | Ajuste | Valor |
   |---|---|
   | Build command | `npm run build` |
   | Entry file | `dist/server.js` |
   | Node | 22 |

   `typescript` y `@types/node` están en `dependencies` a propósito, para que el build funcione aunque Hostinger instale solo dependencias de producción.
4. Subdominio `sync.ecolifescooters.com` + SSL.
5. **Base de datos:** hPanel → Bases de datos → crear una MySQL y copiar host, usuario, contraseña y nombre a `DB_*`.
6. **Variables de entorno** (ver la tabla más abajo). Genera los secretos con:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
7. Desplegar y comprobar `https://sync.ecolifescooters.com/health` → `{"ok":true,"db":true}`. Las migraciones se aplican solas (`RUN_MIGRATIONS_ON_START=true`).

### Despliegue por GitHub Actions

El flujo `.github/workflows/ci-deploy.yml` ejecuta typecheck, lint, tests unitarios y de integración (MariaDB 10.11) en cada push y pull request. En `main`, si todo pasa, compila y instala solo las dependencias de producción en el runner (`npm prune --omit=dev`), sube `dist/`, `migrations/`, `node_modules/` y los `package*.json` por SSH/rsync, reinicia con `tmp/restart.txt` y comprueba `/health`.

Secretos del repositorio (Settings → Secrets and variables → Actions):

| Secreto | Valor |
|---|---|
| `HOSTINGER_SSH_HOST`, `HOSTINGER_SSH_PORT`, `HOSTINGER_SSH_USER` | hPanel → Avanzado → Acceso SSH (el puerto suele ser 65002) |
| `HOSTINGER_SSH_KEY` | clave privada dedicada al despliegue; su pública va en hPanel → Acceso SSH |
| `HOSTINGER_APP_DIR` | carpeta de la Node app en el servidor |
| `HEALTH_URL` | `https://sync.ecolifescooters.com/health` |

Las variables de entorno de la app siguen en hPanel; el flujo nunca las toca. `node_modules` se sube ya instalado porque en el SSH de Hostinger `npm` no está en el PATH (`bash: npm: command not found`, 2026-12-16); ninguna dependencia es nativa.

### Cron en hPanel

hPanel → **Avanzado → Cron Jobs** → cada 5 minutos, comando personalizado:

```bash
curl -s -X POST -H "Authorization: Bearer TU_JOBS_TOKEN" https://sync.ecolifescooters.com/jobs/run
```

Respuesta esperada: `{"ok":true,"orders":{...},"stock":{...}}`.

## 3. Configurar WooCommerce

**Claves REST:** *WooCommerce → Ajustes → Avanzado → REST API → Añadir clave*, con permiso **Lectura/Escritura**. Van en `WOO_CONSUMER_KEY` y `WOO_CONSUMER_SECRET`.

**Webhooks:** *WooCommerce → Ajustes → Avanzado → Webhooks → Añadir*. Crea dos:

| Nombre | Tema | URL de entrega |
|---|---|---|
| Odoo · pedido creado | Pedido creado | `https://sync.ecolifescooters.com/webhooks/woo` |
| Odoo · pedido actualizado | Pedido actualizado | `https://sync.ecolifescooters.com/webhooks/woo` |

Estado *Activo*, versión de API **v3**, y en **Secreto** el mismo valor que `WOO_WEBHOOK_SECRET`. Al guardar, WooCommerce envía un ping (`webhook_id=N`) que la app responde con 200.

## 4. Prueba antes de abrir el tráfico (subtarea 11)

Casos mínimos: pedido con Stripe, pedido con ViaBill, variante (vinilo) con cupón y envío, cliente nuevo y cliente existente, Odoo caído durante un pedido, 20 pedidos seguidos. Revisa cada uno en Odoo y en `GET /status`. Al terminar, borra los pedidos de prueba de Odoo.

---

## Referencia de variables de entorno

Validadas al arrancar (`src/config.ts`). Si falta una obligatoria, la app no arranca y dice cuál.

| Variable | Defecto | Notas |
|---|---|---|
| `NODE_ENV` | `development` | `production` en Hostinger |
| `PORT` | `3000` | Hostinger lo asigna |
| `LOG_LEVEL` | `info` | |
| `PUBLIC_URL` | `http://localhost:3000` | Informativo |
| `JOBS_TOKEN` | — | ≥ 16 caracteres. Para `/jobs/run` |
| `ADMIN_TOKEN` | — | ≥ 16 caracteres. Para `/status` y reintentos |
| `DB_HOST`, `DB_PORT` | `127.0.0.1`, `3306` | En local, `DB_PORT` también es el puerto publicado por Docker |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | — | |
| `RUN_MIGRATIONS_ON_START` | `false` (`.env.example`: `true`) | Recomendado `true` en Hostinger |
| `WOO_URL` | — | `https://ecolifescooters.com` |
| `WOO_CONSUMER_KEY`, `WOO_CONSUMER_SECRET` | — | Lectura/Escritura |
| `WOO_WEBHOOK_SECRET` | — | ≥ 8 caracteres; igual al de los webhooks |
| `SYNC_ORDER_STATUSES` | — (`.env.example`: `processing,completed,cancelled`) | **Obligatorio.** Solo admite `processing`, `completed` y `cancelled` ([D11](adr/0011-pedidos-confirmados-y-cancelados.md)); vacío u otro estado → la app no arranca |
| `WOO_VAT_META_KEYS` | vacío | Metas donde el checkout guarda el NIF |
| `WOO_VAT_INCLUDED_UNTIL` | vacío (desactivado) | Fecha ISO con zona, ej. `2026-12-03T00:00:00Z`. Pedidos anteriores y sin impuestos → base = total / (1 + tipo) ([D13](adr/0013-base-sin-iva-pedidos-antiguos.md)) |
| `WOO_LEGACY_VAT_RATE` | `0.21` | Tipo del IVA incluido en esos pedidos (0–1) |
| `WOO_LEGACY_VAT_EXEMPT_SKUS` | vacío | SKU exentos que no se convierten (ej. `ECO-W53063`, matrícula DGT) |
| `TARGET` | `odoo` | Único valor hoy |
| `SYNC_DRY_RUN` | `false` | `true` = modo pruebas: lee, pero no escribe en Odoo ni en WooCommerce ([ADR-0027](adr/0027-modo-pruebas-dry-run.md), [OPERACION.md](OPERACION.md#modo-pruebas-dry-run)). Requiere la migración `002` |
| `ODOO_URL`, `ODOO_DB`, `ODOO_LOGIN`, `ODOO_API_KEY` | — | Usuario técnico. `ODOO_DB` es el nombre exacto de la base, en minúsculas en Odoo Online (`eco-volt`); con otra grafía JSON-2 responde 404 |
| `ODOO_API` | `json2` | `json2` (19+) o `jsonrpc` (≤ 18) |
| `ODOO_CONFIRM_ORDERS` | `false` (`.env.example`: `true`) | `true` = pedido confirmado ([D11](adr/0011-pedidos-confirmados-y-cancelados.md)); `false` = presupuesto |
| `ODOO_SHIPPING_PRODUCT_SKU` | `ENVIO` | |
| `ODOO_FEE_PRODUCT_SKU` | `CARGO` | |
| `ODOO_ORDER_REF_PREFIX` | `WEB-` | |
| `ODOO_PAYMENT_METHODS` | vacío (`{}`) | JSON `pasarela WooCommerce → nombre del método entrante en Odoo` ([ADR-0023](adr/0023-metodo-de-pago-en-odoo.md)), ej. `{"stripe":"Stripe","viabill_official":"ViaBill","ppcp-gateway":"PayPal","bacs":"Transferencia bancaria"}`. `stripe_klarna` hereda `stripe` y lleva etiqueta *Klarna*. Vacío = no fija `preferred_payment_method_line_id` (las etiquetas `tag_ids` sí se aplican) |
| `STOCK_SYNC_ENABLED` | `false` | Activar solo con `ODOO_CONFIRM_ORDERS=true` (ver [OPERACION.md](OPERACION.md#stock)) |
| `ODOO_STOCK_LOCATION_ID` | vacío | Vacío = todas las ubicaciones internas |
| `ALERT_SMTP_HOST` | vacío | Servidor SMTP para alertas por email ([ADR-0021](adr/0021-alertas-y-estado.md)), ej. `smtp.hostinger.com`. Vacío = solo log en consola |
| `ALERT_SMTP_PORT` | `465` | `465` (TLS implícito en Hostinger) o `587` (STARTTLS) |
| `ALERT_SMTP_SECURE` | automático (`true` en 465) | `true` = TLS implícito; `false` = STARTTLS |
| `ALERT_SMTP_USER`, `ALERT_SMTP_PASS` | vacío | Cuenta SMTP de alertas (se validan juntos si se configuran) |
| `ALERT_EMAIL_FROM` | `ALERT_SMTP_USER` | Remitente de los correos de alerta |
| `ALERT_EMAIL_TO` | vacío | Destinatarios separados por coma (obligatorio si `ALERT_SMTP_HOST` está activo) |
| `ALERT_SMTP_TIMEOUT_MS` | `15000` | Tiempo máximo (ms) por envío SMTP para no bloquear `/jobs/run` |
| `JOBS_BATCH_SIZE` | `20` | Jobs por ejecución de `/jobs/run` |
| `JOBS_TIME_BUDGET_MS` | `25000` | Tiempo máximo por ejecución |
| `JOBS_MAX_ATTEMPTS` | `5` | Antes de `dead` |
