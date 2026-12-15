# Decisiones

Registro de decisiones de diseño: contexto, alternativas y consecuencias. Las más recientes van al final. Si una decisión cambia, no se borra: se marca como **reemplazada** y se añade la nueva.

| # | Decisión | Fecha | Estado |
|---|---|---|---|
| D1 | Seguir en Odoo Online; no migrar a Odoo.sh | 2026-09-29 | Vigente |
| D2 | WooCommerce sigue siendo la tienda; Odoo es el backoffice | 2026-10-22 | Vigente |
| D3 | Integración propia por API; sin n8n ni Make | 2026-10-22 | Vigente |
| D4 | App Node en Hostinger en lugar de plugin de WordPress | 2026-11-10 | Vigente |
| D5 | Núcleo + adaptadores, una instancia por cliente | 2026-11-10 | Vigente |
| D6 | Soportar JSON-2 y JSON-RPC de Odoo | 2026-11-10 | Vigente |
| D7 | Cola en MySQL compatible con MariaDB, sin `SKIP LOCKED` | 2026-11-10 | Vigente |
| D8 | Precios sin IVA; Odoo aplica los impuestos | 2026-11-10 | Vigente de nuevo desde D13 (2026-12-04) |
| D9 | El cobro se queda en WooCommerce | 2026-10-22 | Vigente |
| D10 | Alcance v1 mínimo: pedidos + stock opcional | 2026-11-10 | Vigente; cancelaciones modificadas por D11 |
| D11 | Pedidos confirmados y también cancelados; prioridad Contabilidad | 2026-12-01 | Vigente |
| D12 | Odoo sin IVA en los pedidos: se envía el precio cobrado tal cual | 2026-12-01 | Reemplazada por D13 |
| D13 | Pedidos anteriores a activar el IVA: la integración calcula la base (÷ 1,21) | 2026-12-02 | Implementada (2026-12-04); se activa con `WOO_VAT_INCLUDED_UNTIL` |

---

<a id="d1"></a>
## D1. Seguir en Odoo Online; no migrar a Odoo.sh

**Contexto.** El cliente compró Odoo como SaaS, plan **Custom**, sin una configuración especial. En Odoo Online no se pueden instalar módulos de terceros ni código propio, así que los conectores WooCommerce de Odoo Apps (Webkul, Emipro, Cybrosys…) no sirven.

**Alternativas.**
- Migrar a **Odoo.sh**: permite módulos, pero es un hosting aparte con costo adicional, supone una migración con ventana de corte y obliga a mantener GitHub, ramas y módulos.
- Migrar a **on-premise** o al hosting de un partner: más control, pero requiere mantenimiento.

**Decisión.** Quedarse en Online. El plan Custom **incluye la API externa**, que es lo único que se necesita para integrar desde fuera.

**Consecuencias.** Toda la lógica vive fuera de Odoo. Solo tendría sentido revisarlo si apareciera un desarrollo que la API no permita.

<a id="d2"></a>
## D2. WooCommerce sigue siendo la tienda; Odoo es el backoffice

**Contexto.** El cliente quería "hacer todo desde Odoo". La web vende en **España** (no en Colombia, así que la DIAN no aplica), con **Stripe** y **ViaBill**, y se quiere pasar a una pasarela de **BBVA**.

**Análisis de pasarelas en Odoo Online:**

| Pasarela | ¿Disponible en Odoo Online? |
|---|---|
| Stripe | Sí, nativa |
| ViaBill (pago a plazos, danés) | No: no hay conector, y Online no admite módulos de terceros |
| BBVA (vía Redsys) | No: Redsys no es nativo en Odoo; los módulos que existen son de terceros |

**Decisión.** No rehacer la tienda en el eCommerce de Odoo. WooCommerce se queda como tienda y Odoo hace de backoffice (inventario, ventas, contabilidad).

**Consecuencias.** Hace falta una integración. A cambio: se conservan ViaBill, el SEO y el diseño actual, WooCommerce ya tiene plugins de Redsys y BBVA para el futuro, y no hay que hacer redirecciones 301 de toda la web.

<a id="d3"></a>
## D3. Integración propia por API; sin n8n ni Make

**Contexto.** Se compararon tres caminos: plataformas iPaaS (n8n, Make, Zapier), un plugin de WordPress o un servicio propio. El hosting es Hostinger Business **compartido** (PHP y Node, sin VPS).

**Por qué no n8n ni Make.** n8n autoalojado necesita un VPS que no hay. n8n cloud y Make tienen costo recurrente por ejecución u operación. Además, el cliente no quiere gastos adicionales. Con lógica compleja (anti-duplicados, impuestos, varias pasarelas), los flujos visuales se vuelven difíciles de mantener y de probar.

**Decisión.** Un servicio propio contra la API externa de Odoo.

**Consecuencias.** Más trabajo inicial y mantenimiento propio (las APIs de Odoo cambian entre versiones). A cambio: cero costo de licencias, lógica a medida y código reutilizable.

<a id="d4"></a>
## D4. App Node en Hostinger en lugar de plugin de WordPress

**Contexto.** Las dos opciones eran viables en el hosting actual. Con un plugin, Action Scheduler (incluido en WooCommerce) ya da cola y reintentos. Pero hay otro cliente que podría necesitar una integración con Odoo o Zoho (aún sin confirmar), y la agencia contempla ofrecer "integración WooCommerce → ERP" como servicio.

**Decisión.** App Node independiente en un subdominio (`sync.ecolifescooters.com`). La diferencia de esfuerzo frente al plugin era pequeña, y la app no requiere instalar nada en la web del cliente, porque los webhooks de WooCommerce son nativos.

**Consecuencias.**
- La app se detiene tras inactividad: no puede haber trabajo en segundo plano. Todo se dispara por webhook o por cron (`/jobs/run`).
- Se necesita una base de datos propia (MySQL de hPanel).
- No depende del WordPress del cliente, que trae modificaciones heredadas de un desarrollador anterior.
- La nota inicial de la tarea en Notion ("Verificar ubicación de plugin") quedó obsoleta.

<a id="d5"></a>
## D5. Núcleo + adaptadores, una instancia por cliente

**Decisión.** `src/core/` define un modelo común y el contrato `TargetAdapter`, y no importa nada de WooCommerce ni de Odoo. Cada destino es un adaptador. Hoy hay una instancia por cliente, sin multi-cliente.

**Por qué no multi-cliente ya.** No hay un segundo cliente confirmado. La regla es no subir de fase en la [hoja de ruta](ARQUITECTURA.md#hoja-de-ruta-de-escalabilidad) hasta que un cliente real la pague.

<a id="d6"></a>
## D6. Soportar JSON-2 y JSON-RPC de Odoo

**Contexto.** Aún no se conoce la versión de Odoo del cliente. Odoo 19 introdujo la API **JSON-2** (`/json/2/...`, con bearer). XML-RPC y JSON-RPC están en retirada.

**Decisión.** Una interfaz `OdooTransport` con dos implementaciones, elegida por `ODOO_API`. El adaptador siempre usa parámetros nombrados.

**Consecuencias.** El desarrollo no se bloquea por la versión. Cuando se confirme, basta con una variable de entorno.

<a id="d7"></a>
## D7. Cola en MySQL compatible con MariaDB, sin `SKIP LOCKED`

**Contexto.** Hostinger usa MariaDB, cuya versión exacta no controlamos, y no hay Redis.

**Decisión.** Reservar jobs con un `UPDATE … LIMIT` atómico marcado con un UUID y luego un `SELECT` por ese UUID. La reserva caduca a los 5 minutos. El `payload` se guarda en `LONGTEXT`, no en `JSON`.

**Consecuencias.** Funciona en cualquier MariaDB o MySQL. Se verificó con dos reservas simultáneas contra MariaDB 10.11. Para el volumen previsto (decenas o cientos de pedidos al día) es de sobra.

<a id="d8"></a>
## D8. Precios sin IVA; Odoo aplica los impuestos

**Decisión.** `price_unit` = total de la línea sin IVA (con cupones aplicados) / cantidad. No se fija el impuesto de la línea: Odoo usa el del producto. Así no dependemos del nombre del campo de impuestos de `sale.order.line`, que ha cambiado entre versiones.

> **Reemplazada por [D12](#d12) (2026-12-01).** Los 44 pedidos reales de noviembre tienen `total_tax = 0`: WooCommerce no calcula IVA y el total cobrado es la suma de las líneas. Con esta decisión, Odoo sumaría un 21 % de más. Pendiente de confirmar con contabilidad: [PLAN-PRUEBAS.md §9](PLAN-PRUEBAS.md#9-preguntas-abiertas), pregunta 7.

> **Vigente de nuevo desde [D13](#d13) (2026-12-04):** WooCommerce ya calcula el IVA y Odoo tiene el 21 % no incluido en todos los productos.

**Consecuencias.** Los impuestos en Odoo deben estar como **no incluidos en el precio**. Para detectar desajustes, después de crear cada pedido se compara `amount_total` con lo cobrado y se avisa si hay diferencia; no se bloquea el pedido.

<a id="d9"></a>
## D9. El cobro se queda en WooCommerce

**Decisión.** A Odoo llega el pedido ya pagado. La pasarela (`stripe`, `viabill`…) y el ID de la transacción van en la nota del pedido, para la conciliación bancaria.

**Pendiente.** Mapear cada pasarela a un diario de Odoo cuando se automatice el registro de pagos. Añadir BBVA será solo una entrada más en ese mapeo.

<a id="d10"></a>
## D10. Alcance v1 mínimo

**Dentro:** pedidos y clientes de WooCommerce a Odoo; stock de Odoo a WooCommerce, opcional.

**Fuera, y por qué:**

| Fuera de v1 | Motivo |
|---|---|
| Rehacer la tienda en Odoo | D2 |
| Sincronizar el catálogo completo (crear productos, fotos) | Mucho esfuerzo y poco impacto antes de Black Friday |
| Precios de Odoo a WooCommerce | Riesgo alto durante las ofertas de Black Friday |
| Facturas y pagos automáticos en Odoo | Corresponde al frente de contabilidad (conciliación bancaria) |
| ~~Cancelaciones~~ y reembolsos | Manuales en v1. **Cancelaciones: reemplazado por [D11](#d11)**; los reembolsos siguen siendo manuales |
| Pedidos históricos | Solo entran pedidos a partir de la activación |
| Multi-cliente, Zoho | D5 |

<a id="d11"></a>
## D11. Pedidos confirmados y también cancelados; prioridad Contabilidad

**Contexto.** El cliente quiere priorizar Odoo con el módulo de **Contabilidad**. Con **ViaBill** (financiación a plazos) muchos pedidos pasan de *Pendiente de pago* a *Cancelado* sin llegar a *Procesando*; por ejemplo, el pedido #57330 o un mismo cliente con tres intentos cancelados antes del que se pagó. El cliente quiere verlos todos en Odoo. Además, los pedidos deben entrar como **pedido de venta**, no como presupuesto.

**Decisión.**
- `ODOO_CONFIRM_ORDERS=true` y `SYNC_ORDER_STATUSES=processing,completed,cancelled`.
- El mapper traduce el estado de WooCommerce a un estado común (`confirmed` | `cancelled`). El núcleo y el adaptador no conocen los estados de WooCommerce.
- `upsertOrder` pasa de "crear o salir" a "crear si falta **y llevar al estado pedido**":
  - Un pedido nuevo cancelado se crea y se cancela **sin confirmarlo** (no reserva stock).
  - Un pedido existente en `draft` o `sale` que llega cancelado se cancela con `context.disable_cancel_warning`, y se relee el estado para comprobarlo.
  - `cancel → sale` **nunca** es automático: un job viejo no puede reabrir un pedido cancelado; se deja un aviso.
  - Tras `action_confirm`, se restaura `date_order` con la fecha de compra de WooCommerce.

**Consecuencias.** Corrige que un fallo entre crear y confirmar dejara el pedido como presupuesto para siempre. Odoo tendrá muchos pedidos cancelados (sin efecto contable ni de stock). Siguen abiertos: los pedidos *Fallido*, los reembolsos y la carga de los pedidos acumulados ([PLAN-PRUEBAS.md §9](PLAN-PRUEBAS.md#9-preguntas-abiertas)). Plan de pruebas en [PLAN-PRUEBAS.md](PLAN-PRUEBAS.md).

<a id="d12"></a>
## D12. Odoo sin IVA en los pedidos: se envía el precio cobrado tal cual

**Contexto.** Los 44 pedidos reales de noviembre tienen `total_tax = 0`: WooCommerce no calcula ni desglosa el IVA, y el total cobrado es la suma de las líneas (H12 en [PLAN-PRUEBAS.md](PLAN-PRUEBAS.md)). Con D8, Odoo habría sumado un 21 % de más a cada pedido.

**Alternativas.**
- Impuesto "21 % incluido en el precio" en Odoo: el total cuadra y Odoo desglosa el IVA, pero obliga a configurar bien cada producto en Odoo.
- Calcular la base (precio / 1,21) en la integración: problemas de redondeo, y repite en código una regla fiscal.

> **Reemplazada por [D13](#d13) (2026-12-04).** Lo comprobado en los dos sistemas (lecturas por API): Odoo 20 tiene el impuesto *21% G* **no incluido** (`price_include = false`, compañía en `tax_excluded`) en los 971 productos que existen en WooCommerce y en `ENVIO`, y WooCommerce calcula el IVA desde el pedido 57352 (03-12-2026 00:36 UTC). Es decir, la configuración real es la de D8, no la de esta decisión.

**Decisión (del cliente).** Los productos en Odoo van **sin impuesto de venta**. La integración envía `price_unit` = lo cobrado / cantidad, sin impuesto de línea (como ya hacía). Así, `amount_total` = lo cobrado, sin ningún paso extra.

**Consecuencias.**
- No hace falta cambiar código. El control de totales avisa si algún producto de Odoo conserva un impuesto (`Total distinto` en `sync_log`).
- **Para contabilidad:** Odoo no registrará el IVA incluido en esos importes como impuesto. Si los precios de la web incluyen IVA, la cuota repercutida no aparecerá desglosada en las ventas de Odoo y habrá que tratarla aparte (declaraciones de IVA, facturas). Revisarlo junto con la pregunta 8 (quién emite la factura legal). Si se pasa a "IVA incluido en el precio" en Odoo, la integración sigue sirviendo igual: solo cambia la configuración de los productos.


<a id="d13"></a>
## D13. Pedidos anteriores a activar el IVA: la integración calcula la base (÷ 1,21)

**Estado.** Propuesta el 2026-12-02. **Implementada el 2026-12-04** (alternativa C) en `src/sources/woo/mapper.ts`, desactivada mientras `WOO_VAT_INCLUDED_UNTIL` esté vacía. Los puntos 1 y 2 de "Pendiente para aceptarla" se comprobaron por API (ver abajo).

**Contexto.**
- Se activa el IVA en WooCommerce: los pedidos nuevos traen `tax_lines` y `total_tax > 0`, y sus `total` de línea ya son la base. En Odoo, los productos vuelven a llevar el **21 % no incluido en el precio**; es decir, se vuelve a la premisa de [D8](#d8) y deja de valer [D12](#d12).
- Los pedidos de noviembre (anteriores a la activación) siguen con `total_tax = 0` y sin `tax_lines`, pero su total **ya incluye el IVA** (H12 en [PLAN-PRUEBAS.md](PLAN-PRUEBAS.md)). Se van a cargar todos como base ([PLAN-PRUEBAS.md §9](PLAN-PRUEBAS.md#9-preguntas-abiertas), pregunta 3).
- Si esos pedidos se envían tal cual, Odoo les suma el 21 % encima y entran **inflados un 21 %**.
- **Premisa:** si en Odoo los productos siguieran sin impuesto (D12), esta conversión **no haría falta** y sería un error aplicarla. D13 solo tiene sentido si D12 se revierte.

**Alternativas.**

| | A. Solo «sin impuestos» | B. Solo fecha de corte | C. Fecha de corte **y** sin impuestos |
|---|---|---|---|
| Regla | `total_tax = 0` y sin `tax_lines` → ÷ 1,21 | `date_created_gmt` < corte → ÷ 1,21 | Ambas condiciones a la vez |
| Complejidad | Baja | Baja | Baja (una variable más) |
| Riesgo | **Alto**: después de la activación hay pedidos legítimos con IVA 0 (Canarias, Ceuta y Melilla, exportación, B2B intracomunitario). Se les quitaría un 21 % que nunca se cobró | Medio: un pedido anterior al corte que alguien recalculó en el admin (ya con impuestos) se dividiría dos veces | Bajo: solo convierte pedidos antiguos que de verdad no desglosan el IVA |
| Caducidad | Nunca: la regla vive para siempre | Se puede retirar cuando acabe la carga | Se puede retirar cuando acabe la carga |

**Decisión propuesta: C.** En el mapper de WooCommerce, si `date_created_gmt` < `WOO_VAT_INCLUDED_UNTIL` **y** el pedido no trae impuestos (`total_tax = 0` y `tax_lines` vacío), cada importe se trata como precio con IVA incluido:
- Líneas de producto, envío y cargos: `totalExclTax = total / (1 + tasa)`; `totalTax = total − totalExclTax`.
- `order.total` **no cambia**: sigue siendo lo cobrado. Así el control de totales del adaptador (`amount_total` vs lo cobrado) valida la conversión en cada pedido.
- Variables nuevas: `WOO_VAT_INCLUDED_UNTIL` (fecha ISO en UTC; vacía = desactivado) y `WOO_LEGACY_VAT_RATE` (por defecto `0.21`).
- Se usa la fecha de **creación**, no la de proceso: un pedido de noviembre que cambia de estado en diciembre (webhook) o se reenvía con `replay-order` recibe el mismo trato.
- La regla vive en `src/sources/woo/` (es un detalle de cómo WooCommerce guardaba los precios); `src/core/` y el adaptador de Odoo no se enteran.

**Consecuencias.**
- **Redondeo:** la base se redondea a 2 decimales por línea (como el resto del modelo común), así que `base × 1,21` puede diferir 1 céntimo por línea de lo cobrado (ej. 100 € → 82,64 + 17,35 = 99,99), y más con cantidades > 1 (ver el aprendizaje de la fase 2). Las diferencias aparecerán como `Total distinto` en `sync_log` y el test de contrato K4 dirá si hay que subir la precisión de "Product Price".
- Repite en código una regla fiscal (el motivo por el que D12 la descartó), pero acotada a un rango de fechas cerrado y desactivable por configuración.
- Supone que todos los pedidos de antes del corte son a tipo general (21 %). Si hubo alguno a Canarias o fuera de la UE, se cuela con una base equivocada: revisar la lista con `scripts/woo-orders-report.ts` antes de la carga.
- **Abierto (fuera de D13):** los pedidos legítimos con IVA 0 **después** del corte. Si los productos de Odoo llevan el 21 %, Odoo se lo sumará. Necesitan posiciones fiscales en Odoo o una regla en la integración.
- Al aceptarse: marcar D12 como "Reemplazada por D13", añadir las variables a `src/config.ts`, `.env.example` y `docs/DESPLIEGUE.md`, y actualizar el mapeo en [ARQUITECTURA.md](ARQUITECTURA.md#mapeo-woocommerce--odoo).

**Pendiente para aceptarla** (estado al 2026-12-04).
1. ✅ En Odoo los productos llevan el 21 % **no incluido**: comprobado con `scripts/sku-audit.ts` (971 de 971 productos con *21% G*, `price_include = false`). Falta solo que contabilidad lo dé por bueno.
2. ✅ Activación del IVA en WooCommerce: entre el último pedido sin IVA (57330, 30-11-2026 19:55 UTC) y el primero con IVA (57352, 03-12-2026 00:36 UTC); no hubo pedidos entre medias. Valor recomendado: `WOO_VAT_INCLUDED_UNTIL=2026-12-03T00:00:00Z`. Gracias a la doble condición, cualquier instante de ese intervalo da el mismo resultado.
3. ✅ Tests del mapper con los fixtures reales (`test/woo-real-orders.test.ts`, bloque D13), incluido `iva-incluido-cancelado` (pedido real con IVA). Pendiente: comprobar `amount_total` contra el Odoo real (fase 5, K4).
