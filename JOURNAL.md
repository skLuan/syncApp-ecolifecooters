# Journal

Bitácora del proyecto: qué se intentó, qué se hizo y qué se aprendió, en orden cronológico. **Añade una entrada al final cada vez que trabajes en el proyecto**, también cuando algo no funcione (es lo más útil para quien venga después).

Formato de cada entrada:

```
## AAAA-MM-DD — título corto
**Hecho:** …
**Intentado / descartado:** …
**Aprendido:** …
**Siguiente:** …
```

Las decisiones de diseño con más contexto están en [docs/DECISIONES.md](docs/DECISIONES.md).

---

## 2026-09-29 — Exploración: cómo integrar Odoo con WooCommerce

**Hecho:** inventario de las opciones de integración: conector de Odoo Apps, plugin del lado de WordPress, iPaaS (Zapier, Make, n8n), integración propia por API y CSV manual. Se aclaró la diferencia entre Odoo Online (SaaS), Odoo.sh y on-premise.

**Aprendido:**
- El cliente tiene **Odoo Online, plan Custom**. Casi seguro es Online y no Odoo.sh, que se contrata explícitamente y trae su propio panel. Para confirmarlo, mirar si la URL termina en `.odoo.com`.
- En Online **no se pueden instalar** módulos de terceros: los conectores de Odoo Apps quedan descartados.
- El plan Custom **sí incluye la API externa**, así que la integración desde fuera es viable.
- Pasar a Odoo.sh es posible, pero implica migrar la base, pagar hosting aparte y mantener código → descartado ([D1](docs/DECISIONES.md#d1)).

**Intentado / descartado:** comprar un conector de Odoo Apps (no instalable en Online).

**Siguiente:** elegir entre un plugin de WordPress, n8n/Make o un servicio propio.

## 2026-09-30 — Acceso a la API de Odoo

**Hecho:** se documentó cómo generar la API key: avatar → Mi perfil → Seguridad de la cuenta → Nueva clave API. Se muestra una sola vez.

**Aprendido:** conviene un **usuario técnico** dedicado con permisos mínimos, no la cuenta de una persona. Datos necesarios para conectar: URL, base de datos (el subdominio en Online), login y API key.

## 2026-10-22 — Restricciones reales y decisión de mantener WooCommerce

**Hecho:** se revisaron la web y el hosting.
- Hosting: **Hostinger Business compartido** (PHP y Node, sin VPS).
- La tienda vende en **España** con Stripe y ViaBill; el cliente quiere pasar a una pasarela de **BBVA**.
- Se decidió que **WooCommerce sigue siendo la tienda y Odoo el backoffice** ([D2](docs/DECISIONES.md#d2)).

**Intentado / descartado:**
- **Migrar la tienda al eCommerce de Odoo** (lo pedía el cliente): perdería ViaBill (sin conector y no instalable en Online) y bloquearía BBVA (Redsys no es nativo en Odoo). Solo Stripe es nativo.
- **n8n / Make:** sin VPS para autoalojar n8n y sin presupuesto para costos recurrentes ([D3](docs/DECISIONES.md#d3)).

**Aprendido:** las consideraciones colombianas de mensajes anteriores (DIAN, Wompi, PSE) **no aplican**: el cliente opera en España.

**Siguiente:** elegir entre un plugin de WordPress y una app Node propia en Hostinger.

## 2026-11-10 — Decisión de arquitectura, spec y esqueleto

**Hecho:**
- **App Node en lugar de plugin** ([D4](docs/DECISIONES.md#d4)): el esfuerzo es parecido, no se instala nada en el WordPress del cliente y es reutilizable si otro cliente pide Odoo o Zoho. Diseño núcleo + adaptadores ([D5](docs/DECISIONES.md#d5)) con una hoja de ruta de escalabilidad en 4 fases.
- **Spec (PRD) en Notion** en la tarea *Instalar y configurar Node app integración* (F1 Pre-Black Friday, P0), con 13 subtareas fechadas del 13 al 24 de noviembre.
- **Esqueleto completo:** TypeScript + Fastify 5 + mysql2 + zod 4 + pino, con Vitest y Biome.
  - Webhook con firma HMAC sobre el cuerpo crudo y respuesta al ping de WooCommerce.
  - Cola en MySQL con backoff (5 min → 6 h) y paso a `dead`.
  - Tres capas anti-duplicados (`dedupe_key`, `id_map`, búsqueda por `client_order_ref`).
  - Adaptador Odoo con transportes JSON-2 y JSON-RPC ([D6](docs/DECISIONES.md#d6)), control de totales y stock opcional.
  - `/status` y reintento manual.
- **Verificación:**
  - 29 tests unitarios.
  - Integración contra **MariaDB 10.11 real**: migraciones idempotentes, reservas simultáneas sin solaparse, recuperación de bloqueos caducados.
  - Prueba de punta a punta con la app compilada, un Odoo JSON-2 falso y un WooCommerce falso: webhook → pedido creado y confirmado → `_odoo_id` guardado en WooCommerce → sin duplicados → cron con token → stock.

**Intentado / descartado:**
- `SELECT … FOR UPDATE SKIP LOCKED` para la cola: descartado porque depende de la versión de MariaDB ([D7](docs/DECISIONES.md#d7)).
- Columna `JSON` para el payload: se usa `LONGTEXT` por las diferencias entre MariaDB y MySQL.
- Fijar el impuesto en la línea del pedido: el nombre del campo cambió entre versiones de Odoo; se deja que Odoo use el del producto ([D8](docs/DECISIONES.md#d8)).
- `typescript` como devDependency: se movió a `dependencies` por si Hostinger instala solo producción durante el build.

**Aprendido:**
- En un mock de `fetch`, no se puede reutilizar el mismo objeto `Response` (el cuerpo solo se lee una vez): hay que usar `mockImplementation` que cree uno nuevo en cada llamada.
- Biome 2.6 cambió la clave de configuración `recommended` a `preset`; se corrige con `biome migrate --write`.
- El stock con `free_qty` solo es fiable si los pedidos se **confirman** en Odoo; con presupuestos no hay reserva.

**Siguiente:** subtareas 1 (accesos y decisiones), 2 (auditoría de SKUs) y 3 (subdominio en Hostinger).

## 2026-11-11 — Repositorio en GitHub

**Hecho:** se subió el código a `github.com/skLuan/syncApp-ecolifecooters` (commits `787d074` y `73ebffb`).

## 2026-11-12 — Puerto de MariaDB configurable y documentación

**Hecho:**
- **PR #1** (`7532ee9`): `docker compose up -d` fallaba con `Bind for 0.0.0.0:3306 failed: port is already allocated` porque otro MySQL/MariaDB local ya usaba el 3306. Ahora el puerto publicado sale de `${DB_PORT:-3306}`. Compose y `dotenv` leen el mismo `.env`, así que `DB_PORT=3307` mueve a la vez el puerto publicado y el de conexión. También se invirtió el orden del arranque: crear `.env` antes del `up`.
- **Documentación:**
  - `README.md` reorganizado como punto de entrada.
  - Nuevos en `docs/`: `ARQUITECTURA.md`, `DESPLIEGUE.md` (con la referencia de variables), `OPERACION.md` (runbook y guardia de Black Friday) y `DECISIONES.md` (D1–D10).
  - `CLAUDE.md` y este journal.
  - `.claude/worktrees/` añadido a `.gitignore`.

**Aprendido:** `SYNC_ORDER_STATUSES` vacío significa que no se sincroniza ningún pedido. Hay que rellenarlo siempre (`processing,completed`).

**Siguiente:** las mismas subtareas 1–3. Preguntas abiertas bloqueantes:
- ¿Versión de Odoo (y por tanto `ODOO_API`)?
- ¿El pedido entra como presupuesto o confirmado (`ODOO_CONFIRM_ORDERS`)?
- ¿Qué estado de WooCommerce dispara el envío? Propuesta: *Procesando*.
- ¿Existen en Odoo los productos de servicio (envío, matrícula DGT, taller)?

## 2026-12-01 — Nuevo alcance (Contabilidad, cancelados) y plan de pruebas

**Hecho:**
- El cliente prioriza Odoo con Contabilidad. Los pedidos entran **confirmados** y se envían **también los cancelados**, que con ViaBill son muchos ([D11](docs/DECISIONES.md#d11)).
- [docs/PLAN-PRUEBAS.md](docs/PLAN-PRUEBAS.md): hallazgos, tabla de estados WooCommerce → Odoo, casos de prueba por capa, metas de cobertura y plan por fases que no depende del subdominio.
- Responde dos preguntas abiertas del 12 de noviembre: confirmar = sí; estados = `processing,completed,cancelled`.

**Aprendido (revisando el código):**
- Si algo falla entre `create` y `action_confirm`, el reintento devuelve `alreadyExisted` y el pedido se queda como presupuesto para siempre (H1).
- `action_cancel` sobre un pedido confirmado devuelve un asistente en lugar de cancelar si no se pasa `disable_cancel_warning` (H4), y `action_confirm` sobrescribe `date_order` (H3). Las dos cosas están pendientes de confirmar contra el Odoo real (test de contrato).
- Vitest también ejecuta las copias de `.claude/worktrees/`: los 58 tests son 29 duplicados.

**Siguiente:** fases 0–2 del plan (higiene de la suite, tests en rojo para D11, implementación). Pedir claves REST de solo lectura de WooCommerce y una base duplicada de Odoo. Llevar las preguntas de §9 al cliente (pedidos *Fallido*, reembolsos, pedidos acumulados desde el 24 de noviembre).

## 2026-12-01 — Fases 0–2 del plan de pruebas: D11 implementado

**Hecho:**
- **Fase 0:** `vitest.config.ts` (excluye `.claude/`, `test/integration/` y `test/contract/`), `@vitest/coverage-v8` y los scripts `test:coverage`, `test:int` y `test:odoo`. Biome ahora respeta el `.gitignore` (`vcs.useIgnoreFile`); antes `npm run lint` fallaba por el `biome.json` de la copia en `.claude/worktrees/`.
- **Fase 1:** `test/fakes/odoo.ts`, un Odoo falso **con estado** que imita a Odoo: `action_confirm` pisa `date_order` y `action_cancel` devuelve el asistente si no se pasa `disable_cancel_warning`. Tests nuevos del adaptador (A1–A13), del procesador (P1–P6), del mapper (M1, M3–M6), del webhook (W1–W4) y `test/config.test.ts` (C1–C3). Hubo 16 en rojo antes de implementar.
- **Fase 2:**
  - `OrderState` (`confirmed` | `cancelled` | `null`) en el modelo. El mapper lo calcula con `WOO_STATUS_TO_STATE`.
  - `upsertOrder` crea el pedido si falta y siempre lo reconcilia con el estado pedido; nunca reabre un pedido cancelado.
  - El procesador manda a `dead` los estados sin equivalente y registra "Actualizado en odoo… estado → X".
  - `config.ts` rechaza un `SYNC_ORDER_STATUSES` vacío o con estados no admitidos.
  - `.env.example` y la documentación actualizados.
- **Resultado:** 69 tests unitarios en verde (eran 29); cobertura del 61 % al 73 %. `processor.ts`, `config.ts`, `mapper.ts` y `webhooks.ts` al 100 % de líneas.

**Respuestas del cliente:** los pedidos *Fallido* no entran en Odoo, pero quieren saber por qué fallan (informe, más adelante). Se importa noviembre entero como base. Los reembolsos y el filtro por pasarela siguen sin respuesta.

**Aprendido:** con cantidad > 1, `price_unit = total / cantidad` puede tener más de 2 decimales. Si Odoo lo redondea a 2 (precisión "Product Price"), el total no cuadra (ej. 100 € / 7). Hoy solo genera un aviso; el test de contrato K4 dirá si hace falta subir la precisión en Odoo.

**Siguiente:** fase 3 (fixtures reales anonimizados con las claves REST del `.env`), fase 4 (integración con MariaDB) y fase 5 (contrato contra una base **duplicada** de Odoo). El `.env` local sigue con `ODOO_CONFIRM_ORDERS=false` y sin `cancelled`: cámbialo solo si `ODOO_URL` apunta a una base de pruebas.

## 2026-12-01 — Fase 3: pedidos reales de noviembre y fixtures anonimizados

**Hecho:**
- `WooClient.listOrders` (paginado, solo lectura) con tests, y tests de `WooClient` (clasificación de errores, `setOrderMeta`).
- `scripts/woo-orders-report.ts`: informe de un rango de fechas **sin datos personales**.
- `scripts/capture-fixture.ts` + `scripts/lib/anonymize.ts`: anonimización por lista blanca y comprobación final que aborta si se cuela un valor personal. Tiene su propio test con un pedido inventado lleno de datos personales falsos.
- 7 fixtures reales anonimizados en `test/fixtures/woo/` (ViaBill cancelado, rechazado y fallido; Stripe completado y en proceso; PayPal; empresa con instalación) y `test/woo-real-orders.test.ts`.
- **Resultado:** 83 tests (eran 69); cobertura del 78 %.

**Aprendido (44 pedidos de noviembre):**
- **H11, bloqueante:** 90 de 92 líneas sin SKU. Hoy todos los pedidos irían a `dead`.
- **H12, bloqueante:** WooCommerce no calcula IVA (`total_tax = 0` en todos), así que D8 queda en revisión. Con la configuración actual, Odoo sumaría un 21 % de más.
- 38 de 44 pedidos son de ViaBill cancelados. `viabill_status` (`cancelled`, `rejected`, `pending`) es el dato del "por qué" que quiere el cliente, incluido el pedido *Fallido*.
- PayPal (`ppcp-gateway`) es una tercera pasarela. Ninguna empresa trae NIF. Todos los clientes son invitados.
- El plugin PDF numera facturas en WooCommerce. La instalación en taller va dentro del precio de la línea.

**Intentado / descartado:**
- La primera versión de la comprobación de fugas marcaba como personales todas las metas de Stripe: la regla `/ip/` coincidía con "str**ip**e". Se cambió a `(^|_)ip(_|$)`. La comprobación hizo su trabajo: abortó antes de escribir.
- `tsx` no ejecuta `await` de nivel superior en archivos fuera del proyecto (formato CJS): los scripts viven en `scripts/` y se ejecutan desde la raíz.

**Siguiente:** llevar al cliente y a contabilidad las preguntas 6 (SKU), 7 (IVA) y 8 (quién factura) de PLAN-PRUEBAS §9; son bloqueantes. Mientras tanto, la fase 4 (integración con MariaDB) no depende de ellas. Fase 5: solo hay Odoo de producción; plan en modo seguro en §8.

## 2026-12-01 — Fase 4: integración con MariaDB real; error de zona horaria en la cola

**Hecho:**
- `vitest.config.ts` con modos: `npm test` (unitarios), `npm run test:int` (`--mode integration`) y `npm run test:odoo` (`--mode contract`). El `--exclude ""` de la fase 0 no anulaba las exclusiones de la configuración: `test:int` no habría ejecutado nada.
- `test/integration/`: BD aparte `ecolife_sync_test` (se borra y se crea en cada archivo). 14 tests:
  - migraciones idempotentes, dedupe, payload utf8mb4, ciclo de vida, reintentos programados, `dead` → `retry`;
  - 4 reservas simultáneas desde 2 pools sin compartir jobs; reserva caducada retomada;
  - `id_map` upsert, `sync_log` y `sync_state`;
  - procesador de punta a punta (processing → reinicio → webhook repetido → cancelled = 1 pedido cancelado; pedido real sin SKU → `dead` sin tocar Odoo).
- **H16 arreglado:** `run_after` tomaba `DEFAULT CURRENT_TIMESTAMP` (zona de la sesión) y se comparaba con `UTC_TIMESTAMP()`. Con un MySQL en +02:00, un pedido nuevo esperaba 2 horas. Ahora el pool fija `SET time_zone = '+00:00'` por conexión y `enqueue` escribe `run_after = UTC_TIMESTAMP()`. El test I6 falló antes del arreglo.
- **D12 (decisión del cliente):** Odoo sin IVA en los pedidos; se envía el precio cobrado tal cual. Reemplaza a D8. No requiere cambios de código.

**Aprendido:** `timezone: 'Z'` en mysql2 solo convierte objetos `Date` en el cliente; no cambia la zona de la sesión del servidor. Cualquier `DEFAULT CURRENT_TIMESTAMP` queda en hora del servidor.

**Siguiente:** el cliente migra los SKU (H11, único bloqueo); al terminar, volver a ejecutar `scripts/woo-orders-report.ts` para comprobar que no queda ninguna línea sin SKU. Fase 5 (contrato contra Odoo de producción en modo seguro) con el visto bueno de contabilidad. Comentar a contabilidad la consecuencia de D12 sobre el IVA repercutido.

## 2026-12-02 — D13 (propuesta): base ÷ 1,21 para los pedidos anteriores al IVA

**Hecho:** se registró [D13](docs/DECISIONES.md#d13) como propuesta. Se revisó el código: **no está implementado**. `mapper.ts` copia `line_items[].total` en `totalExclTax` sin mirar `total_tax` ni la fecha.

**Intentado / descartado:** usar solo la condición «sin impuestos». Después de activar el IVA hay pedidos legítimos con IVA 0 (Canarias, exportación, B2B UE), y se les quitaría un 21 % que no se cobró. Se propone fecha de corte **y** sin impuestos.

**Aprendido:** D13 contradice a D12. Con los productos de Odoo sin impuesto (D12), los pedidos de noviembre entran bien tal cual; solo se inflan si Odoo vuelve al 21 % no incluido. Hay que confirmar con contabilidad cuál de las dos configuraciones queda.

**Siguiente:** confirmar la reversión de D12 y la fecha exacta de activación del IVA. Después: `WOO_VAT_INCLUDED_UNTIL` + `WOO_LEGACY_VAT_RATE`, cambio en el mapper con tests sobre los fixtures reales y actualización de ARQUITECTURA.md.

## 2026-12-04 — SKU migrados, fase 5 (lecturas) y D13 implementado

**Hecho:**
- `scripts/sku-audit.ts` (solo lecturas en los dos lados): cruza el catálogo de WooCommerce (595 productos → 983 artículos con variaciones) con la Referencia interna de Odoo y revisa impuestos, productos de servicio y los SKU de los pedidos de un rango. `scripts/lib/env.ts` gana `odooFromEnv()`.
- **H11 resuelto:** 971/971 SKU de WooCommerce existen activos en Odoo, sin repetidos en ninguno de los dos lados. En los pedidos del 1-11 al 5-12 hay 96 de 100 líneas resolubles.
- **Fase 5, parte de lectura:** Odoo **20.0+e**, `json2`. El impuesto *21% G* está **no incluido** en todos los productos y en `ENVIO`, y la compañía está en `tax_excluded`. `/products?sku=` de WooCommerce sí encuentra variaciones (se puede quitar el TODO de `findProductBySku`).
- **WooCommerce activó el IVA** (`calc_taxes = yes`, precios con IVA incluido). Primer pedido con impuestos: 57352 (03-12 00:36 UTC); último sin impuestos: 57330 (30-11 19:55 UTC).
- **D13 implementado** (alternativa C) y D12 marcado como reemplazado; D8 vuelve a estar vigente.
  - `WOO_VAT_INCLUDED_UNTIL`, `WOO_LEGACY_VAT_RATE` y `WOO_LEGACY_VAT_EXEMPT_SKUS` en `config.ts`.
  - `tax_lines` en el esquema.
  - Tests con los 7 fixtures de noviembre y uno nuevo con IVA (`iva-incluido-cancelado`, pedido 57352).
- Mensaje del 404 de JSON-2 corregido: ahora apunta a `ODOO_DB`, con test.
- **Resultado:** 91 tests unitarios (eran 84) y 14 de integración en verde.

**Intentado / descartado:**
- La primera ejecución de la auditoría falló con 404 en `/json/2/...`, y el mensaje sugería que la versión era anterior a la 19. La causa real: `ODOO_DB=Eco-volt`. Odoo Online nombra la base en minúsculas (`eco-volt`, visible en `POST /web/database/list`), y con otra grafía responde 404 en HTML. Sin la cabecera `X-Odoo-Database` funcionaba. Se corrigió el `.env` local.
- Descargar las variaciones de una en una tardaba más de 5 minutos. Ahora se descargan de 6 en 6 y las lecturas de Odoo van primero, para fallar rápido: unos 2,5 minutos.

**Aprendido:**
- `line_items[].sku` en la REST API se calcula con el producto **actual**, no con el del momento de la compra. Por eso los pedidos de noviembre ya traen SKU, salvo el producto 56830 (*Smartgyro Rockway GT 2026*), que ya no existe y aparece en 4 pedidos cancelados.
- **H17:** la *Matrícula DGT* (ECO-W53063) está exenta en WooCommerce (`tax_status = none`), pero en Odoo lleva el 21 %. Los `line_items` no traen nada que la distinga, así que la integración necesita una lista explícita de SKU exentos para D13.
- No existe el producto `CARGO` en Odoo. Ningún pedido trae `fee_lines`, pero el primero que los traiga irá a `dead`.

**Siguiente:**
- **Cliente o contabilidad:**
  - quitar el impuesto de la *Matrícula DGT* en Odoo (H17);
  - poner SKU a las 6 variaciones de *Batería 12V* (57338);
  - decidir qué hacer con los 4 pedidos cancelados del producto 56830 (crear SKU o no cargarlos);
  - crear `CARGO` en Odoo o confirmar que no habrá cargos;
  - visto bueno formal a D13.
- **Local:** añadir al `.env` `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z` y `WOO_LEGACY_VAT_EXEMPT_SKUS=ECO-W53063`.
- **Fase 5 (escritura):** pedido `TEST-` para K2–K4 con el visto bueno de contabilidad. Después, fase 6 (`replay-order` y carga de noviembre).

## 2026-12-15 — SKU resueltos (H11) y aclaración D12 / D13

**Hecho:**
- Se volvió a ejecutar `scripts/woo-orders-report.ts` (1 nov → 16 dic de 2026, 48 pedidos). **H11 casi resuelto:** de 113 líneas solo **4 sin SKU** (antes 90 de 92), y las 4 son el mismo producto: `56830` *Patinete Eléctrico Smartgyro Rockway GT 2026*. Hasta que tenga SKU, esos 4 pedidos irían a `dead`.
- Los totales cuadran en 48/48 pedidos (líneas + envío + cargos = total).
- Aclaración del cliente: **D12 es la decisión vigente.** D13 queda como módulo opcional y apagable (apagado por defecto) para los pedidos antiguos, por si siguen sin IVA tras haber añadido el IVA a todos los productos. `docs/DECISIONES.md` actualizado. 

**Aprendido:**
- Ya hay 4 pedidos con `prices_include_tax = true` y `total_tax > 0` (los `completed` con factura del plugin PDF). Son los primeros con IVA desglosado; hay que ver cómo entran en Odoo con los productos sin impuesto (D12): el control de totales avisará si no cuadran.
- Aparecen estados no sincronizables: `on-hold` (`bacs`, transferencia) y `pending` (`stripe_klarna`). Hoy no se sincronizan; falta decidir si una transferencia debe entrar al confirmarse el pago.
- De los 48 pedidos, 40 son ViaBill cancelados (30 `cancelled`, 6 `rejected`, 4 `pending`) y 1 `failed`.

**Intentado / descartado:** nada nuevo.

**Siguiente:**
1. Poner SKU al producto 56830 y volver a pasar el informe (meta: 0 líneas sin SKU).
2. Crear el subdominio y la Node app en Hostinger (pendiente en Notion: Valen y Luan), variables de entorno y cron `/jobs/run`.
3. Fase 5: test de contrato contra Odoo en modo seguro (`action_cancel`, `date_order`), con el visto bueno de contabilidad.
4. Cargar las ventas acumuladas de la web (pendiente en Notion) cuando el despliegue esté verificado.
5. Activar `WOO_VAT_INCLUDED_UNTIL` solo si se confirma D13.

## 2026-12-16 — Plan en ADRs, conclusión del IVA y arreglo del despliegue

**Hecho:**
- **ADRs:** las decisiones pasan a `docs/adr/`, un archivo por decisión y con sección de **alcance** (dentro / fuera / pendiente).
  - D1–D13 → ADR-0001…0013, con el texto original.
  - Nuevos 0014–0022: despliegue, factura legal, carga histórica, reembolsos, conciliación, catálogo, stock, alertas e informe de fallidos.
  - `docs/DECISIONES.md` queda como índice de anclajes (`#d1`…`#d13`) para no romper enlaces antiguos.
  - Espejo en Notion: base de datos *ADRs* en la tarea de la integración.
- **IVA cerrado:** los precios de WooCommerce llevan IVA incluido por necesidad (el desglose no funcionaba), y el cliente quiere ver el IVA en Odoo, que recoge todos los puntos de venta. Odoo se queda con los precios sin IVA y el 21 % no incluido (ADR-0008), y el parche ÷ 1,21 para los pedidos anteriores al 3 de diciembre (ADR-0013) pasa a **aceptado**.
- **Deploy por Actions (ADR-0014):** el primer run falló con `bash: npm: command not found` en el SSH de Hostinger. Ahora `node_modules` se instala en el runner y se sube con rsync.
- **Respuestas del cliente** anotadas en `docs/PREGUNTAS-ABIERTAS.md`:
  - las facturas manuales de prueba se borraron;
  - la carga va desde el 1 de noviembre, como calibración.
- **Auditoría de SKU:** Batería 12V y `CARGO` resueltos.

**Aprendido:**
- Odoo numera la factura al validarla y exige series correlativas: el número del pedido web no puede ser el número de factura.
- En pedidos manuales, Odoo pone el precio de tarifa **actual**. Las diferencias de 1–6 € frente a la web eran ofertas distintas, no IVA.
- El 56830 sigue sin producto en Odoo: está en la papelera de la web con SKU `ECO-W56830`.

**Siguiente:**
- Probar el deploy nuevo y confirmar el reinicio con `tmp/restart.txt`.
- Cargar en hPanel `WOO_VAT_INCLUDED_UNTIL` y `WOO_LEGACY_VAT_EXEMPT_SKUS`.
- Respuesta sobre la factura legal (ADR-0015, bloqueante).
- Matrícula DGT y 56830 (ADR-0019).

## 2026-12-16 — Flujo de venta completo y ADRs 0023–0032

**Hecho:** 10 ADRs nuevos, todos en estado *Propuesta*:
- 0023: método de pago estructurado;
- 0024: registro del cobro y comisiones de Stripe con cuentas puente;
- 0025: UTM y origen;
- 0026: completar direcciones de contactos sin pisar datos;
- 0027: modo pruebas con `SYNC_DRY_RUN`;
- 0028: dirección del catálogo por fases;
- 0029: envíos;
- 0030: pasarela BBVA/Redsys;
- 0031: flujo venta → factura → cobro, con sus huecos;
- 0032: CRM y listas, con consentimiento RGPD.

También: recomendación A en ADR-0015 (Odoo emite la factura legal) y preguntas nuevas en `PREGUNTAS-ABIERTAS.md` §11.

**Aprendido (revisando el código):**
- La pasarela solo llega a Odoo como texto en la nota del pedido.
- `upsertPartner` nunca actualiza un contacto existente. Por eso los contactos importados se quedan sin calle.
- Los campos de seguimiento (UTM) no se rellenan, aunque WooCommerce guarda `_wc_order_attribution_*` en 45 de 48 pedidos.
- Odoo no "comprueba con el banco" antes de facturar: el cobro ya está capturado. El banco solo concilia liquidaciones agrupadas por pasarela.

**Siguiente:**
- Decidir ADR-0015.
- Después, implementar en este orden:
  1. ADR-0027 (dry-run), para probar sin miedo;
  2. ADR-0026 (direcciones);
  3. ADR-0023 (método de pago);
  4. ADR-0025 (UTM);
  5. con ADR-0015 = A: factura y cobro (ADR-0031 y ADR-0024).

## 2026-12-16 — ADR-0027 (dry-run) y ADR-0025 (UTM) implementados

**Hecho:**
- **Dry-run (ADR-0027):** `SYNC_DRY_RUN=true`.
  - `DryRunTransport` deja pasar las lecturas de Odoo (lista blanca) y simula las escrituras con IDs negativos y un estado simulado. El adaptador recorre el mismo camino que en producción.
  - `DryRunIdMap` no toca `id_map`.
  - `DryRunTarget` devuelve las escrituras como `notes`, un campo nuevo y genérico de `UpsertResult` que el procesador guarda en `sync_log`. Los datos personales del contacto se ocultan.
  - `DryRunWooClient` y `ReadOnlyStateStore`: ni `_odoo_id`, ni stock, ni cursor.
  - Migración `002`: estado `dry_run` en `sync_jobs`. Un evento repetido o `/jobs/:id/retry` lo vuelve a poner en cola.
  - `/health` muestra `dryRun`.
- **UTM (ADR-0025):** el mapper saca `attribution` de las metas `_wc_order_attribution_*`, ya normalizado. El adaptador busca o crea `utm.source`, `utm.medium` y `utm.campaign` y los pone en el `sale.order` al crearlo. Un error permanente en UTM solo avisa.
- Docs: ADRs 0025 y 0027 pasan a *Aceptada (implementada)*; también `ARQUITECTURA.md` (mapeo y estados), `OPERACION.md` (procedimiento de dry-run), `DESPLIEGUE.md`, `.env.example` y `README.md`.
- 21 tests nuevos (112 en total), typecheck y lint en verde.

**Intentado / descartado:**
- Registrar las escrituras desde el propio transporte en `sync_log`: el transporte no conoce el job. Se descartó en favor de `notes` en el resultado.
- Que en dry-run el job terminara en `done`: la deduplicación impediría después procesarlo de verdad.
- Lista negra de métodos de escritura: un método nuevo se colaría. Se usa una lista blanca de lecturas.
- Simular `amount_total`: depende de los impuestos de Odoo. En dry-run se omite y el adaptador salta el control de totales.

**Aprendido:**
- Las metas reales se llaman `_wc_order_attribution_utm_source` (no `_utm_source`). En tráfico directo, `utm_source = "(direct)"`.
- En la doc de la base (`/doc/utm.campaign.json`), `utm.campaign` exige `name` y `title`, y `utm.medium` tiene `active`. Si no se busca con `active_test: false`, un medio archivado acaba duplicado.
- `=ilike` toma `_` como comodín: `black_friday` encajaría con `black-friday`. Hay que escaparlo.

**No verificado:**
- Tests de integración de la cola (`npm run test:int`): Docker no estaba en marcha.
- Dry-run contra el Odoo real: pendiente de un pedido real con `SYNC_DRY_RUN=true`.

**Siguiente:**
- Probar el dry-run en local contra `eco-volt` con 2–3 pedidos de noviembre y revisar las notas con contabilidad.
- ADR-0026 (direcciones) y ADR-0023 (método de pago); `replay-order` con `--dry-run`.

## 2026-12-16 — ADR-0026 (direcciones), ADR-0023 (método de pago y etiquetas) y replay-order --dry-run

**Hecho:**
- **Verificación de esquema en Odoo 20.0+e (`eco-volt`, solo lectura):** confirmado mediante `fields_get` que en `sale.order` el campo *Método de pago* es `preferred_payment_method_line_id` (`many2one` → `account.payment.method.line`, con dominio `payment_type = 'inbound'`, heredado también por `account.move`) y *Etiquetas* es `tag_ids` (`many2many` → `crm.tag`). Hoy en `eco-volt` solo existe `Transferencia bancaria` como línea entrante específica (`Stripe`, `ViaBill` y `PayPal` siguen pendientes de crear en los diarios).
- **ADR-0026 (direcciones de contactos):**
  - Nuevo `src/targets/odoo/partner-address.ts` + actualización de `OdooAdapter.upsertPartner`: al encontrar un contacto existente (tanto por búsqueda por email como ya mapeado en `id_map`), lee `street`, `street2`, `zip`, `city`, `country_id` y `phone` y escribe únicamente los campos vacíos sin sobrescribir nunca datos editados en Odoo (`street2` solo se rellena si también faltaba `street`).
  - Nuevo `scripts/backfill-partner-addresses.ts` (`scripts/lib/backfill.ts`): recorre pedidos de WooCommerce en un rango de fechas, agrupa por email priorizando el pedido más reciente, corre en `--dry-run` por defecto usando `DryRunTransport` y exige `--apply` para escribir. Salida RGPD: solo IDs, nombres de campo y recuentos.
- **ADR-0023 (método de pago y etiquetas):**
  - Nueva variable `ODOO_PAYMENT_METHODS` en `src/config.ts` (validada con zod, por defecto `{}`), `.env.example` y `docs/DESPLIEGUE.md`.
  - `OdooAdapter.resolvePayment`: busca `account.payment.method.line` con `payment_type = 'inbound'` y asigna `preferred_payment_method_line_id` (con caché positiva; `stripe_klarna` hereda `stripe`); busca o crea `crm.tag` y asigna `tag_ids` (*Stripe*, *Klarna*, *ViaBill*, *PayPal*, *Transferencia bancaria*…). La nota con el ID de transacción queda intacta. Un método sin configurar/inexistente o un `PermanentError` solo añade aviso sin bloquear el pedido.
- **ADR-0027 (`replay-order`):**
  - Nuevo `scripts/replay-order.ts` (`scripts/lib/replay.ts`): acepta IDs de pedido o rango `--from`/`--to`, corre en `--dry-run` por defecto usando `DryRunTransport`, `DryRunIdMap` y `DryRunTarget`, y exige `--apply` para escribir en Odoo y WooCommerce.
  - Guard en `OdooAdapter`: las cachés internas (`utmCache`, `tagCache`, `paymentMethodCache`) no guardan IDs negativos (`< 0`) de dry-run para que cada simulación empiece limpia.
- **Docs y tests:** ADRs `0023`, `0026` y `0027`, `docs/adr/README.md`, `ARQUITECTURA.md`, `DESPLIEGUE.md`, `OPERACION.md`, `README.md` y `.env.example` actualizados; 24 tests unitarios nuevos (`test/partner-address.test.ts`, `test/payment-method.test.ts`, `test/replay-order.test.ts` y `test/config.test.ts`).

**Intentado / descartado:**
- Crear automáticamente `account.payment.method.line` desde el adaptador: descartado porque cada línea depende del diario bancario/contable elegido por contabilidad.
- Rellenar `street2` cuando `street` ya tiene valor en Odoo: descartado para evitar mezclar líneas de dos direcciones distintas si el contacto se editó a mano.
- Cachear IDs negativos de `DryRunTransport` en `tagCache`/`utmCache`: descartado porque alteraría el conteo de IDs ficticios al simular varios pedidos seguidos.

**Aprendido:**
- En `account.payment.method.line` coexisten filas `inbound` (cobros) y `outbound` (pagos a proveedores) con el mismo nombre (`Manual Payment`, `Pago manual`). Filtrar `payment_type = 'inbound'` evita errores de dominio en `sale.order.preferred_payment_method_line_id`.
- En el deploy actual a `https://sync.ecolifescooters.com`, el subdominio responde con `x-powered-by: PHP/8.4.28` (*Próximamente*) y devuelve HTML 404 en `/health` (configuración de Web App Node en hPanel pendiente por parte de quien tiene acceso a Hostinger).

**No verificado:**
- Tests de integración contra MariaDB (`npm run test:int`): Docker no estaba en marcha en este entorno.
- Ejecución real de `scripts/replay-order.ts --dry-run` y `scripts/backfill-partner-addresses.ts --dry-run` contra `eco-volt` con `.env` de producción (requiere claves REST y API key de Odoo en `.env`).

**Siguiente:**
- Corregir el enrutamiento Node en hPanel para que `https://sync.ecolifescooters.com/health` sirva la app Node (no PHP) y desbloquear el job de deploy.
- Crear en Odoo (`eco-volt`) las líneas de método de pago entrante (`Stripe`, `ViaBill`, `PayPal`) y cargar `ODOO_PAYMENT_METHODS` en hPanel.
- Ejecutar `scripts/replay-order.ts --dry-run` con 2–3 pedidos reales de noviembre y `scripts/backfill-partner-addresses.ts --dry-run` para validar con contabilidad.
