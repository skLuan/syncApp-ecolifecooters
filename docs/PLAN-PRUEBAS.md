# Plan de pruebas y de trabajo

Estado: **2026-12-04 — fases 0 a 4 hechas; fase 5 (solo lecturas) hecha**: 91 tests unitarios y 14 de integración en verde; H1–H7, H10–H12 y H16 resueltos. **H11 (SKU) desbloqueado**: 971 de 971 SKU de WooCommerce existen en Odoo. Quedan H17 (matrícula DGT con IVA en Odoo) y la parte de escritura de la fase 5 (K2–K4). Este documento guía el trabajo mientras el subdominio `sync.ecolifescooters.com` no está activo. Todo lo de las fases 0 a 6 se puede hacer sin el subdominio.

## 1. Qué cambió

Decisiones del cliente (ver [D11](adr/0011-pedidos-confirmados-y-cancelados.md)):

1. **La prioridad es Odoo con el módulo de Contabilidad.** Lo que importa es que cada pedido esté en Odoo, con su estado y su importe correctos.
2. **Los pedidos entran en Odoo como pedido de venta confirmado, no como presupuesto** → `ODOO_CONFIRM_ORDERS=true`.
3. **También se envían los cancelados.** Con ViaBill (financiación a plazos) muchos pedidos pasan de *Pendiente de pago* a *Cancelado* sin pasar nunca por *Procesando*. Ejemplo real: el pedido #57330 (ViaBill: `Cancelled`), y un mismo cliente con tres pedidos cancelados (#57326, #57327, #57328) antes del que se pagó (#57329).

Hasta ahora el diseño solo enviaba pedidos pagados (`processing,completed`) y dejaba las cancelaciones fuera de v1 ([D10](adr/0010-alcance-v1.md)). Por eso, el primer bloque de tests describe el nuevo comportamiento antes de programarlo.

## 2. Hallazgos en el código actual

| # | Hallazgo | Impacto | Prioridad |
|---|---|---|---|
| H1 | Si la app se cae (o Odoo da 5xx) **entre `create` y `action_confirm`**, el reintento encuentra el pedido en `id_map`, devuelve `alreadyExisted` y **nunca lo confirma**. El pedido se queda como presupuesto para siempre. | Rompe el requisito "pedido, no presupuesto" | **P0** |
| H2 | Un pedido que ya existe en Odoo no cambia nunca de estado: *Procesando → Cancelado* en WooCommerce no hace nada en Odoo. | Rompe el requisito de cancelados | **P0** |
| H3 | `action_confirm` de Odoo sobrescribe `date_order` con la fecha actual (a verificar en el test de contrato). Los pedidos reintentados o cargados más tarde tendrían la fecha de sincronización, no la de compra. | Contabilidad: pedidos en el periodo equivocado | **P0** |
| H4 | `action_cancel` sobre un pedido confirmado **devuelve un asistente en lugar de cancelar**, salvo que se pase `context: { disable_cancel_warning: true }`. Por API parece que funcionó, pero el pedido sigue confirmado. | Cancelación falsa y silenciosa | **P0** |
| H5 | Jobs fuera de orden: si el job `processing` falla y se reintenta **después** de que el job `cancelled` ya se aplicó, la lógica nueva podría volver a confirmar un pedido cancelado. | Estado incorrecto en Odoo | **P0** |
| H6 | Vitest ejecuta también las copias de `.claude/worktrees/` (58 tests = 29 × 2). | Ruido y falsos verdes | P1 |
| H7 | No hay medición de cobertura (`@vitest/coverage-v8` no está instalado). | No se pueden fijar metas | P1 |
| H8 | No hay tests automatizados de `MysqlJobQueue`, `id_map`, migraciones, `WooClient`, `config.ts`, `runStockSync` ni `fetchStockChanges`. Lo de MariaDB se verificó a mano el 10 de noviembre. | Regresiones invisibles | P1 (BD), P2 (stock) |
| H9 | `price_unit = total / cantidad` con cantidad > 1 puede no cuadrar al redondear en Odoo (ej. 100,00 € / 3). Hoy solo genera un aviso, y no hay test. | Total distinto en contabilidad | P1 |
| H10 | El fixture es inventado. No hay pedidos reales de ViaBill, cancelados, de invitado ni con empresa y NIF. | Falsa confianza en el mapper | P1 — ✅ 7 fixtures reales en `test/fixtures/woo/` |

Hallazgos en los **44 pedidos reales de noviembre** (`scripts/woo-orders-report.ts`, sin datos personales):

| # | Hallazgo | Impacto | Prioridad |
|---|---|---|---|
| H11 | **90 de 92 líneas no tienen SKU** en WooCommerce; los 44 pedidos tienen al menos una línea sin SKU. Solo `ECO-CHALECO-REFLECTANTE` y `SG-K5-PRO-LR-DGT` lo tienen. | **Hoy todos los pedidos irían a `dead`** (`productos sin SKU`). Tampoco funcionaría el stock. | ✅ Resuelto (2026-12-04): el cliente rellenó los SKU. `scripts/sku-audit.ts`: 971/971 artículos con SKU existen activos en Odoo, sin repetidos; quedan 6 variaciones publicadas sin SKU (*Batería 12V*, 57338) y el producto 56830 (*Smartgyro Rockway GT 2026*, ya no existe) en 4 pedidos cancelados de noviembre |
| H12 | **WooCommerce no calcula IVA**: `total_tax = 0` y sin `tax_lines` en los 44 pedidos, con `prices_include_tax: false`. El total cobrado es la suma de las líneas. Es decir, los precios de la web son finales (IVA incluido de hecho), pero WooCommerce no lo desglosa. | La premisa de [D8](adr/0008-precios-sin-iva-odoo-aplica-impuestos.md) (líneas sin IVA y Odoo suma el impuesto) **no se cumple**: Odoo sumaría un 21 % de más a cada pedido. | ✅ Resuelto por [D13](adr/0013-base-sin-iva-pedidos-antiguos.md) (2026-12-04): WooCommerce calcula el IVA desde el 03-12 y los pedidos anteriores se convierten a base |
| H13 | Volumen y mezcla: **38 de 44 pedidos son de ViaBill cancelados** (`viabill_status`: 29 `cancelled`, 5 `rejected`, 4 `pending`); 1 fallido de ViaBill (`rejected`); 5 pagados (4 Stripe, 1 PayPal). | Odoo tendrá muchos más cancelados que ventas. `viabill_status` es el dato del "por qué" que pidió el cliente | Información |
| H14 | **PayPal** (`ppcp-gateway`) es una tercera pasarela, no documentada. 10 pedidos tienen empresa, pero **ninguno tiene NIF** (el checkout no lo pide). Todos los clientes son invitados. | Facturas B2B sin NIF; conciliación de PayPal | P1 |
| H15 | El plugin **WooCommerce PDF Invoices** numera facturas en WooCommerce (3 pedidos completados). La **instalación en taller** (+9 a +19,99 €) va sumada dentro del precio de la línea (`_ecolife_install_cost`). Hay regalos a 0 € (28 líneas). Stripe y PayPal guardan su comisión en metas (`_stripe_fee`, `_ppcp_paypal_fees`). | Doble numeración de facturas si Odoo también factura; ingresos de servicio mezclados con producto | P1 (contabilidad) |

Hallazgo de la fase 4 (MariaDB real):

| # | Hallazgo | Impacto | Prioridad |
|---|---|---|---|
| H16 | `run_after` tomaba `DEFAULT CURRENT_TIMESTAMP`, que usa la **zona horaria de la sesión**, pero la cola compara con `UTC_TIMESTAMP()`. `timezone: 'Z'` de mysql2 no cambia la sesión. Con un MySQL en +02:00, un pedido nuevo esperaba **2 horas** antes de procesarse (test I6, en rojo antes del arreglo). | Retrasos invisibles en producción según el servidor de Hostinger | ✅ Arreglado: el pool fija `time_zone = '+00:00'` y `enqueue` escribe `run_after = UTC_TIMESTAMP()` |
| H17 | El producto **ECO-W53063 (*Matrícula DGT*, 19,99 €) no lleva IVA en WooCommerce** (`tax_status = none`; en el pedido 57352 su línea llega con `total_tax = 0`), pero en Odoo tiene *21% G*. Aparece en 8 pedidos (7 de noviembre, todos cancelados). | Odoo le suma 4,20 € y el total no cuadra (`Total distinto`). En los pedidos de noviembre, D13 lo dividiría por 1,21 sin motivo | Integración: `WOO_LEGACY_VAT_EXEMPT_SKUS=ECO-W53063` (no se convierte). **Odoo: quitar el impuesto del producto** (contabilidad) |

## 3. Comportamiento esperado (lo que los tests fijan)

El mapper traduce el estado de WooCommerce a un estado común; el núcleo y el adaptador **no** conocen los estados de WooCommerce (regla 1 de `CLAUDE.md`).

| Estado WooCommerce | Estado común | No existe en Odoo | Ya existe en Odoo |
|---|---|---|---|
| `processing`, `completed` | `confirmed` | crear → confirmar → restaurar `date_order` | `draft` → confirmar · `sale` → nada · `cancel` → **no tocar** + aviso |
| `cancelled` | `cancelled` | crear → cancelar **sin confirmar** (no reserva stock) | `draft`/`sale` → cancelar con `disable_cancel_warning` y **releer el estado** · `cancel` → nada · bloqueado o facturado → `PermanentError` (dead + alerta) |
| `pending`, `on-hold`, `checkout-draft` | — | ignorado (el webhook responde 200 `ignored`) | ignorado |
| `failed`, `refunded` | — | ignorado **hasta decidirlo** (ver §9) | ignorado |

Reglas transversales:

- **La transición `cancel → sale` nunca es automática.** Resuelve H5: un job viejo no puede deshacer uno nuevo.
- **La reconciliación de estado se aplica también cuando el pedido ya existía.** Resuelve H1 y H2: `upsertOrder` deja de ser "crear o salir" y pasa a ser "crear si falta y llevar al estado pedido".
- **Mapeo antes que nada.** Se mantiene: el `id_map` se guarda justo después de `create`, antes de confirmar o cancelar.

## 4. Capas de prueba

| Capa | Qué cubre | Herramienta | Cuándo corre | ¿Necesita el subdominio? |
|---|---|---|---|---|
| **Unitarias** | Mapper, validación, adaptador Odoo (transporte falso), procesador, webhook (`app.inject`), config, `WooClient` (`fetch` simulado), stock | Vitest + dobles de `test/helpers.ts` | `npm test`, siempre | No |
| **Integración BD** | `MysqlJobQueue` (reserva concurrente, caducidad, dedupe), `id_map`, migraciones idempotentes | Vitest contra MariaDB de `docker compose` | `npm run test:int` (fuera de `npm test`) | No |
| **Contrato Odoo** | Que lo que el transporte falso supone sea verdad en el Odoo real: versión/API, `action_confirm`, `action_cancel` y su asistente, `date_order`, impuestos e `amount_total` | Script opcional contra una **base duplicada** de Odoo, nunca la de producción | A mano: `npm run test:odoo` con `ODOO_CONTRACT=1` | No |
| **Punta a punta local** | Pedido real de WooCommerce → firma → `localhost/webhooks/woo` → cola → Odoo de pruebas | Script `replay-order`: lee el pedido por REST, lo firma con `WOO_WEBHOOK_SECRET` y lo envía a la app local | A mano | No |
| **Humo en Hostinger** | Arranque, migraciones, `/health`, cron, webhook real | Checklist de [DESPLIEGUE.md](DESPLIEGUE.md) | Al activar el subdominio | **Sí** |

El script `replay-order` también sirve para cargar los pedidos acumulados desde el retraso de la salida a producción (ver §9, pregunta 3).

## 5. Casos de prueba

Prioridad: **P0** = bloquea la salida, **P1** = antes de producción, **P2** = después.

### 5.1 Mapper y validación — `test/mapper.test.ts`

| ID | Caso | P |
|---|---|---|
| M1 | `processing` y `completed` → `confirmed`; `cancelled` → `cancelled` | P0 |
| M2 | Pedido ViaBill cancelado real (anonimizado): mapea pasarela, cliente invitado y totales | P0 |
| M3 | Estado sin equivalente (`pending`, `failed`…) → estado común `null`, nunca uno por defecto. El procesador lo manda a `dead` y la config no deja arrancar con él | P0 |
| M4 | Cliente invitado (`customer_id: 0`) → `externalId` indefinido | P1 |
| M5 | Empresa con NIF en `_billing_nif`: `vat` en mayúsculas, `company` presente | P1 |
| M6 | `fee_lines` y envío a 0 € (se omite) | P1 |
| M7 | País distinto de ES, provincia vacía | P2 |

### 5.2 Adaptador Odoo — `test/odoo-adapter.test.ts`

El `FakeOdoo` necesita recordar el `state` de cada `sale.order` y responder a `action_confirm`, `action_cancel` y `write` como Odoo, **incluido el asistente de H4**.

| ID | Caso | P |
|---|---|---|
| A1 | Pedido confirmado nuevo: `create` → `action_confirm` → `write date_order` con la fecha de WooCommerce (H3) | P0 |
| A2 | Pedido cancelado nuevo: `create` → `action_cancel`; **nunca** llama a `action_confirm` | P0 |
| A3 | Existe en `draft` y llega `confirmed` → confirma (H1: caída entre crear y confirmar) | P0 |
| A4 | Existe en `sale` y llega `cancelled` → cancela con `context.disable_cancel_warning` y relee `state === 'cancel'` | P0 |
| A5 | `action_cancel` devuelve un asistente y el estado sigue en `sale` → error, nunca éxito silencioso (H4) | P0 |
| A6 | Existe en `cancel` y llega `confirmed` (job viejo) → no llama a nada y devuelve aviso (H5) | P0 |
| A7 | Existe en el estado pedido → no hace ninguna escritura (idempotencia) | P0 |
| A8 | `id_map` guardado antes de confirmar o cancelar: si `action_confirm` lanza `RetryableError`, el mapeo ya existe | P0 |
| A9 | Odoo responde `UserError` al cancelar un pedido bloqueado o facturado → `PermanentError` | P1 |
| A10 | Mismo email en cuatro pedidos (caso #57326–#57329) → un solo `res.partner` | P1 |
| A11 | Dirección de envío ya existente → se reutiliza; país no encontrado → `country_id: false` | P1 |
| A12 | Cantidad 3 y total 100,00 € → aviso de total distinto (H9) | P1 |
| A13 | Control de totales en un pedido cancelado: no genera aviso falso | P1 |

### 5.3 Procesador — `test/processor.test.ts`

| ID | Caso | P |
|---|---|---|
| P1 | Secuencia `processing` → `cancelled` del mismo pedido: un solo `sale.order`, estado final `cancel` | P0 |
| P2 | Fuera de orden: el job `processing` falla, el `cancelled` se aplica y después se reintenta el `processing` → sigue cancelado | P0 |
| P3 | Un estado que no está en `syncStatuses` → job `done` con entrada `info` en `sync_log` | P1 |
| P4 | Falla `setOrderMeta` → job `done` y aviso en `sync_log` (el pedido ya está en Odoo) | P1 |
| P5 | Los avisos del adaptador se escriben en `sync_log` como `warn` | P1 |
| P6 | Ejecución en curso → `skippedBusy`; tipo de job desconocido → `dead` | P2 |

### 5.4 HTTP — `test/webhook.test.ts`

| ID | Caso | P |
|---|---|---|
| W1 | `cancelled` con `SYNC_ORDER_STATUSES=processing,completed,cancelled` → encolado con `dedupeKey` `woo:order:<id>:cancelled` | P0 |
| W2 | Mismo pedido en `processing` y luego `cancelled` → dos jobs (no se deduplican entre sí) | P0 |
| W3 | JSON inválido → 400; sin `id` o `status` → 400 | P1 |
| W4 | `/status` y `/jobs/:id/retry` exigen `ADMIN_TOKEN`; id no numérico → 400; inexistente → 404 | P1 |

### 5.5 Configuración — `test/config.test.ts` (nuevo)

| ID | Caso | P |
|---|---|---|
| C1 | `SYNC_ORDER_STATUSES` vacío → error al arrancar (lección del 12 de noviembre) | P1 |
| C2 | Estado en `SYNC_ORDER_STATUSES` que el mapper no sabe traducir → error al arrancar | P1 |
| C3 | `bool`: `true`/`1` → true; cualquier otro valor → error; tokens de menos de 16 caracteres → error | P2 |

### 5.6 Integración BD — `test/integration/*.int.test.ts` (nuevo)

| ID | Caso | P |
|---|---|---|
| I1 | Migraciones dos veces seguidas → sin error ni cambios | P1 |
| I2 | Dos `claim` simultáneos → no comparten ningún job | P1 |
| I3 | Job en `running` con reserva caducada (más de 5 min) → otro proceso lo retoma | P1 |
| I4 | `enqueue` con `dedupeKey` repetido → `false` y una sola fila | P1 |
| I5 | `id_map.set` dos veces con la misma clave → actualiza, no duplica | P1 |
| I6 | Sesión de MySQL en +02:00 → un job nuevo se toma enseguida (H16) | P0 |
| I7 | El pool de la app deja cada sesión en UTC | P1 |
| I8 | Procesador + cola + `id_map` reales: processing → reinicio → webhook repetido → cancelled = un pedido, cancelado; pedido real sin SKU → `dead` sin tocar Odoo | P0 |

Se ejecutan con `docker compose up -d && npm run test:int`, en la BD `ecolife_sync_test` (se borra y se crea en cada archivo; no toca los datos de desarrollo).

### 5.7 Contrato Odoo — `test/contract/odoo.contract.test.ts` (nuevo, opcional)

Corre contra una **base duplicada** de Odoo Online (en *odoo.com/my/databases → Duplicar*, marcada como base de pruebas). Crea pedidos con prefijo `TEST-` y los cancela al terminar.

| ID | Qué confirma | P |
|---|---|---|
| K1 | La versión y el transporte (`json2` o `jsonrpc`): decide `ODOO_API`. ✅ 2026-12-04: **Odoo 20.0+e**, `json2`. `ODOO_DB` debe ir en minúsculas (`eco-volt`): con `Eco-volt` JSON-2 responde 404 | P0 |
| K2 | `action_confirm` cambia `date_order` (H3) y un `write` posterior lo restaura | P0 |
| K3 | `action_cancel` sobre `sale` sin contexto devuelve el asistente; con `disable_cancel_warning`, cancela (H4) | P0 |
| K4 | Producto con IVA 21 % no incluido: `amount_total` = lo cobrado en WooCommerce con el fixture real. Lectura ✅ (2026-12-04): *21% G* no incluido en todos los productos y en `ENVIO`; falta el pedido de prueba | P0 |
| K5 | Cancelar un pedido con factura publicada: qué error devuelve (define A9) | P1 |
| K6 | El usuario técnico tiene permisos para todo lo anterior y nada más | P1 |

### 5.8 Stock y alertas (P2)

`runStockSync` con `WooClient` y destino falsos: variaciones agrupadas por padre, lotes de 100, `notInWoo`, el cursor solo avanza si todo salió bien. Con `ODOO_CONFIRM_ORDERS=true`, el stock ya es viable, pero la prioridad es la contabilidad.

## 6. Fixtures reales (RGPD)

Necesitamos pedidos reales porque el fixture actual es inventado. Plan:

1. Leer por la REST API (solo lectura) unos 6 pedidos representativos: ViaBill cancelado (#57330), ViaBill pagado, Stripe pagado, fallido (#57322), invitado y empresa con NIF.
2. **Anonimizarlos antes de guardarlos**: nombre, email, teléfono, calle, NIF, IP y `transaction_id` sustituidos por valores ficticios con el mismo formato. Se conservan importes, SKUs, pasarela, estados y la estructura de `meta_data`.
3. Guardarlos en `test/fixtures/woo/<caso>.json`. Nunca se suben datos reales a Git.

**Hecho (2026-12-01).** `scripts/capture-fixture.ts` copia solo una lista blanca de campos (`scripts/lib/anonymize.ts`, con su test). Antes de escribir, comprueba que ningún valor personal del original aparece en el fixture; si aparece, aborta sin escribir. Para regenerarlos (el orden fija los ids 90001–90007):

```bash
npx tsx scripts/capture-fixture.ts 57330:viabill-cancelado 57304:viabill-rechazado-varias-lineas \
  57322:viabill-fallido 57038:stripe-completado-factura 57321:stripe-procesando \
  57329:paypal-procesando 57120:empresa-instalacion-con-sku
```

Los tests de `test/woo-real-orders.test.ts` fijan H11–H15 sobre estos pedidos.

Requisito: claves REST de WooCommerce de **solo lectura** (se generan en el admin de WordPress; no dependen del subdominio).

## 7. Metas de cobertura

Medidas con `@vitest/coverage-v8` sobre los tests unitarios:

| Zona | Líneas | Ramas |
|---|---|---|
| `src/core/` | ≥ 90 % | ≥ 85 % |
| `src/sources/woo/mapper.ts`, `types.ts`, `signature.ts` | ≥ 95 % | ≥ 90 % |
| `src/targets/odoo/adapter.ts` | ≥ 90 % | ≥ 90 % |
| `src/http/` | ≥ 80 % | ≥ 75 % |
| `src/db/`, `src/server.ts`, `src/container.ts` | Sin meta unitaria: las cubren la integración y el humo |

La meta sirve para encontrar huecos, no es un fin en sí misma. Los casos P0 de la §5 importan más que el porcentaje.

## 8. Plan de trabajo

| Fase | Qué | Bloqueado por | Resultado |
|---|---|---|---|
| **0. Higiene** ✅ | `vitest.config.ts` (excluir `.claude/` y `test/integration`, `test/contract`), `@vitest/coverage-v8`, scripts `test:int`, `test:odoo`, `coverage` | — | Suite limpia y medible (H6, H7) |
| **1. Tests en rojo** ✅ | Casos P0 de §5.1–5.4 con el `FakeOdoo` con estado | — | La especificación de D11 escrita como tests |
| **2. Implementación** ✅ | Estado común en el modelo, mapper, reconciliación en `upsertOrder`, `.env.example` (`cancelled`, `ODOO_CONFIRM_ORDERS=true`), documentación | Fase 1 | P0 en verde; H1–H5 resueltos |
| **3. Fixtures reales** ✅ | Script de captura y anonimización; M2, M4, M5 con datos reales | Claves REST de solo lectura | Mapper probado con pedidos de verdad (H10) |
| **4. Integración BD** ✅ | §5.6 contra MariaDB de Docker | — | Automatiza lo verificado a mano (H8) |
| **5. Contrato Odoo** (lecturas ✅) | §5.7. Sin base de pruebas, se hará **contra producción en modo seguro**: solo lecturas (versión, impuestos, productos, permisos) y, para K2–K4, un único pedido de prueba con prefijo `TEST-`, que se cancela al terminar y que contabilidad conoce de antemano | API key del usuario técnico + visto bueno de contabilidad para el pedido de prueba | Se confirman las suposiciones del `FakeOdoo` |
| **6. Punta a punta local** | `replay-order` con fixtures reales contra el Odoo de pruebas; revisar a mano 10 pedidos con contabilidad. Después, **carga de noviembre** (respuesta 3) | Fases 3 y 5 | Pedidos reales en Odoo de pruebas, revisados por contabilidad |
| **7. Stock y alertas** | §5.8 y subtarea 10 (alertas por email) | — | P2 |
| **8. Humo en Hostinger** | Checklist de despliegue y primeros pedidos reales | **Subdominio activo** | Producción |

Las fases 0, 1, 2 y 4 se pueden empezar ya. Las fases 3 y 5 necesitan accesos que conviene pedir hoy (ver §9).

## 9. Preguntas abiertas

> La lista viva de preguntas para el cliente y contabilidad está en [PREGUNTAS-ABIERTAS.md](PREGUNTAS-ABIERTAS.md); esta sección queda como histórico.

Para el cliente o su contabilidad:

1. **Pedidos *Fallido*** (ej. #57322): ~~¿también se envían?~~ **Respondida (2026-12-01): no entran en Odoo.** Pero el cliente quiere saber **por qué fallaron** para plantear una estrategia (p. ej. rechazos de ViaBill). Pendiente para más adelante: un informe aparte, sin crear nada en Odoo.
2. **Reembolsos (`refunded`)**: ¿se cancela el pedido en Odoo, o contabilidad hace una factura rectificativa a mano? Propuesta: no tocarlo en v1 y avisar en `sync_log`. *Sin responder.*
3. **Pedidos acumulados**: ~~¿se cargan?~~ **Respondida: sí, se importa noviembre de 2026 entero como base.** Se hará con `replay-order` en la fase 6, primero contra la base de pruebas de Odoo; los anti-duplicados lo hacen seguro.
4. **Filtrar por pasarela en Odoo**: hoy la pasarela va en la nota del pedido. ¿Contabilidad necesita filtrar o agrupar por Stripe o ViaBill? Si sí, propuesta: etiquetas del pedido (`tag_ids`). *Sin responder.*
5. **Facturas**: ¿contabilidad factura desde Odoo a partir de estos pedidos? Sigue fuera de alcance ([D10](adr/0010-alcance-v1.md)), pero condiciona K5.

**Bloqueantes descubiertas con los datos reales (fase 3):**

6. **SKU (H11).** ✅ *Resuelto (2026-12-04): el cliente migró los SKU; ver `scripts/sku-audit.ts`.* ¿Cómo se identifica cada producto en Odoo? Propuesta: el cliente rellena el SKU en WooCommerce (producto y variación) y la misma **Referencia interna** en Odoo; `scripts/woo-orders-report.ts` lista los productos vendidos sin SKU. Alternativa si no da tiempo: una tabla de correspondencia `product_id/variation_id` de WooCommerce → producto de Odoo, cargada en `id_map`.
7. ~~**IVA (H12).**~~ **Respondida: Odoo sin IVA ([D12](adr/0012-odoo-sin-iva-precio-cobrado.md)).** Texto original: ¿Los precios de la web incluyen IVA? Casi seguro que sí (venta a consumidores en España). Si es así, propuesta para contabilidad: en Odoo, impuesto **"21 % incluido en el precio"** en los productos (o forzado por la integración en cada línea), y la integración envía el precio cobrado tal cual. Así `amount_total` coincide al céntimo con lo cobrado. Hace falta reemplazar D8.
8. **Facturas (H15).** ¿Quién emite la factura legal: el plugin PDF de WooCommerce u Odoo? Si es Odoo, conviene desactivar la numeración del plugin para no tener dos series.

**Producción (2026-12-01):** solo hay acceso a la base de **producción** de Odoo; no se puede crear otra. Consecuencias para la fase 5 en §8.

Accesos que hay que pedir:

- Claves REST de WooCommerce de solo lectura (fase 3).
- Una base duplicada de Odoo para pruebas, la versión de Odoo y la API key de un usuario técnico en esa base (fase 5).

## 10. Ejemplos

Pedido nuevo cancelado (A2) con un `FakeOdoo` que recuerda el estado:

```ts
it('crea el pedido cancelado sin confirmarlo nunca', async () => {
  const odoo = new FakeOdoo();
  const cancelled = { ...order, state: 'cancelled' as const };
  await new OdooAdapter(odoo, new MemoryIdMap(), { ...opts, confirmOrders: true }).upsertOrder(
    cancelled,
  );

  expect(odoo.calls.map((c) => c.method)).not.toContain('action_confirm');
  expect(odoo.orders.get(501)?.state).toBe('cancel');
});
```

Asistente de cancelación (A5): el `FakeOdoo` imita a Odoo y no cancela sin el contexto.

```ts
case 'sale.order.action_cancel': {
  const so = this.orders.get(ids[0]);
  const ctx = (params.context ?? {}) as Record<string, unknown>;
  if (so.state !== 'draft' && !ctx.disable_cancel_warning) {
    return { type: 'ir.actions.act_window', res_model: 'sale.order.cancel' } as T;
  }
  so.state = 'cancel';
  return true as T;
}
```

Jobs fuera de orden (P2):

```ts
it('un reintento viejo de "processing" no reabre un pedido ya cancelado', async () => {
  // job 1 (processing) falla con RetryableError; job 2 (cancelled) se aplica;
  // después se reintenta el job 1.
  expect(odoo.orders.get(501)?.state).toBe('cancel');
  expect(syncLog.entries.some((e) => /cancelado en Odoo/.test(e.message))).toBe(true);
});
```
