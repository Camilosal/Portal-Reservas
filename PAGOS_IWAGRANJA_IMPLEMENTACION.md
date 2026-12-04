# Operación de pagos IwaGranja en Reservas

## Alcance

Esta implementación cubre en Reservas los intentos `IWG-` de suscripción Productor, la validación del evento canónico de Wompi, la entrega HMAC a `POST /api/billing/reservas`, la cola durable de salida y los casos operativos. El navegador sigue siendo informativo; la activación y la vigencia se deciden en IwaGranja. También se conserva la regresión de `ORD-` y `RSV-`; un `VOIDED` posterior a un pago aprobado abre revisión y no se interpreta como reembolso.

No se modificó Producción ni la infraestructura global. Los datos históricos y Wompi Sandbox siguen pendientes de validación autorizada.

## Persistencia y seguridad

- `pago_eventos` guarda cada evento por su `event_id` estable, el mínimo del resultado firmado, sus intentos y el estado de entrega. No guarda el cuerpo completo del webhook ni datos del comprador.
- `pago_revisiones` conserva casos incluso cuando Reservas no tiene todavía la referencia. El cierre registra actor, resolución y evidencia.
- La transición financiera IWG y la creación del evento/caso ocurren en una transacción de PostgreSQL. Se usa un bloqueo por ID Wompi y bloqueo de fila del pago; el índice único es la defensa final entre rutas concurrentes.
- Las rutas de Strapi son internas y requieren autenticación de Strapi. Las pantallas y acciones BFF de Operaciones pasan por la sesión administrativa existente.
- La consulta de conciliación se limita a `iwagranja/subscription`, usa cursor `(created_at, document_id)` y no devuelve PII, secretos, tarjetas ni payloads.

## Contrato de entrega y reintentos

El callback solo se considera recibido cuando trae JSON estructurado con `ok: true` y un `paymentStatus` conocido. Un acuse con `reviewRequired: true` o `paymentStatus: "review"` detiene los reintentos y mantiene un caso abierto. La respuesta 404 exacta `Pago no encontrado para la referencia enviada.` se clasifica como referencia desconocida; una página HTML o un 404 distinto es un fallo de integración.

Se permiten siete intentos automáticos contando el despacho inicial. Las demoras tras cada fallo temporal son 30 s, 2 min, 10 min, 30 min, 2 h y 24 h. Se respeta `Retry-After` hasta 24 h cuando el receptor devuelve 429 u otro error temporal. Una referencia desconocida solo se reintenta durante diez minutos; luego queda en revisión. Cada evento se reclama con lease de 90 s y un token de fencing; el webhook y el scheduler completan el mismo evento mediante compare-and-set. Un reenvío manual conserva el `eventId`, registra actor/motivo/evidencia y empieza un nuevo ciclo de intentos.

El scheduler local existente sigue usando Redis y `IWAGRANJA_PAYMENT_OUTBOX_SECRET`. El worker debe correr con `STRAPI_URL` y `STRAPI_TOKEN` de su servicio; no se deben imprimir valores de secretos en logs.

## Atención operativa

1. Abrir `/pagos/revisiones` y buscar por referencia o ID Wompi. Revisar ambiente, motivo, estado de entrega, intentos y antigüedad.
2. Corregir primero la causa externa o de configuración. Si procede recuperar el evento, usar **Reenviar el mismo evento** e indicar el ticket y la evidencia. La idempotencia de IwaGranja depende del mismo `eventId`.
3. Cerrar el caso solo después de resolverlo; registrar una resolución y una referencia de evidencia. El cierre no cambia el estado financiero ni ejecuta un reembolso.
4. Usar `/pagos/conciliacion` para exportar por páginas las referencias, importes, estados financieros/de entrega y fechas. Para comparar activación contra IwaGranja se necesita su reporte de solo lectura autorizado; el endpoint externo no está conectado en este checkout.

La ruta `POST /api/pagos/reintentar-resultados` exige el bearer `IWAGRANJA_PAYMENT_OUTBOX_SECRET`. Una respuesta vacía, HTML o JSON sin el reporte `{inspected, delivered, failed, skipped}` cuenta como error del scheduler.

## Migración y reversión

`20261124000100-preflight-wompi-transaction-uniqueness.js` no cambia filas: detiene el arranque si encuentra un ID Wompi vacío, con espacios externos o repetido, y no imprime valores. Después del preflight, el esquema de Strapi crea el índice `pagos_wompi_transaction_id_unique_idx`; PostgreSQL permite varios `NULL` en este índice único.

Antes de aplicar en una base existente, generar un reporte de solo lectura con conteos por duplicados, nulos, vacíos y espacios, además de referencias/ambientes/estados asociados. Si el preflight falla, conservar las filas, conciliar cada caso con Operaciones y repetirlo después de una resolución aprobada. No normalizar ni eliminar IDs automáticamente.

Para revertir una versión de desarrollo, detener el worker y el webhook, respaldar/exportar primero los eventos y casos pendientes, retirar `unique` y el índice nombrado del esquema de pago y volver a iniciar Strapi para sincronizar el esquema anterior. Si el índice requiere una retirada manual, hacerlo solo tras detener escrituras y verificar nombre/definición; no borrar pagos, eventos ni casos. La migración `down` es deliberadamente no-op porque Strapi sincroniza este índice desde el content type. Una reversión del código anterior no interpreta la nueva bandeja de salida: mantener la copia y la lista de eventos pendientes hasta terminar la recuperación.

## Evidencia y pendientes

- Tests locales: suites de preflight, contratos HMAC/ACK, worker y webhooks; regresión con PostgreSQL real y Wompi Sandbox pendiente.
- R1: no hay reporte autorizado del histórico en esta entrega. El test PostgreSQL aislado se omitió porque `RESERVAS_TEST_DATABASE_URL` no está configurada.
- R2: migración y modelo listos; faltan ejecutar preflight, creación limpia, actualización de esquema y colisión simultánea contra PostgreSQL aislado.
- R3/R4: flujo implementado; faltan pruebas de transacción/lease en Strapi+PostgreSQL y dos workers concurrentes con Redis aislado.
- R5: reporte local de solo lectura listo; falta conectar un reporte/exporte autorizado de IwaGranja y comparar activaciones reales.
- R6: Sandbox Wompi, pares HMAC de prueba y prueba de ciclo completo pendientes. No se hizo corte de Producción.
- Actualizar el plan maestro API-03–09, DATA-01–03, OPS-03/04 y QA-02/03 desde el checkout Gallinero autorizado; este cambio se limita al código de Reservas.

## Adenda de conciliación y evidencia — 2026-11-24

`/pagos/conciliacion` permite filtrar por estado de entrega, ambiente, referencia o ID Wompi; conserva esos filtros al avanzar por el cursor estable `(created_at, document_id)`. El reporte sigue siendo local a Reservas y no compara IwaGranja ni Wompi.

El worker valida el reporte estructurado `{inspected, delivered, failed, skipped}` y registra también `reviewed` y `exhausted` cuando aparecen. El scheduler emite advertencias para fallos y trabajos enviados a revisión o agotados; no hay una alerta externa configurada o verificada en este entorno.

Verificación local actual: `npm test` pasó 92 de 94 pruebas y omitió 2 integraciones que requieren PostgreSQL; `npx tsc --noEmit --pretty false` en Strapi y `npm run build` en Astro terminaron correctamente. `pg_isready` respondió en `127.0.0.1:5432`, pero no había credenciales de prueba para autenticarse y no se consultó ni modificó ninguna base. Redis y Wompi Sandbox no se probaron. El runbook no autoriza el corte de Producción.

## Adenda · Exportación HMAC y cruce con IwaGranja — 2026-11-24

El panel `/pagos/conciliacion` ahora consulta, además de los eventos locales, `GET /api/v1/integrations/billing/reconciliation` de IwaGranja desde el servidor de Reservas. La petición firma `timestamp.GET.ruta-y-query-canonicalizados` con HMAC-SHA256; la ruta receptora verifica firma y una ventana de cinco minutos. El reporte remoto incluye pagos Wompi y eventos de ciclo de suscripción, paginados por fecha e ID. El BFF permite filtros por ambiente, referencia/ID, tamaño de página y cursores independientes.

La comparación identifica coincidencias por referencia y señala diferencias visibles de importe, ambiente, moneda o ID de transacción, además de pagos aprobados sin evento aplicado y eventos `payment_review_required`. “Solo en página” no se presenta como ausencia en la base: una página parcial no permite concluir que el otro sistema carezca del registro. Wompi no se consulta desde esta vista, y el endpoint no entrega IDs de granja, PII ni payloads.

La integración requiere `IWAGRANJA_RECONCILIATION_URL` y `IWAGRANJA_RECONCILIATION_HMAC_SECRET` en Reservas. El mismo secreto debe configurarse como `RESERVAS_RECONCILIATION_HMAC_SECRET` en IwaGranja; el endpoint debe publicarse en HTTPS. Los nombres se añadieron a `.env.example`, pero no se copiaron ni configuraron secretos en este entorno. Sin configuración, el panel conserva el reporte local y muestra el estado de la conexión.

Verificación posterior de esta adenda: `npm test` pasó 95 de 97 pruebas y omitió 2 integraciones que requieren PostgreSQL; `npm run build` de Reservas finalizó correctamente. En IwaGranja pasaron `npm run typecheck`, ESLint focalizado y las cuatro suites dirigidas (14/14). Las pruebas usan datos y una URL de base de datos sintéticos; no hubo conexión real entre servicios ni a una base de pagos.

El build de IwaGranja también terminó correctamente con `DATABASE_URL` sintética; Next generó las 209 páginas e incluyó `/api/v1/integrations/billing/reconciliation` como ruta dinámica. No se inició ni desplegó ningún contenedor.

## Adenda de pruebas PostgreSQL temporales — 2026-11-24

La prueba local de intentos se ejecutó contra PostgreSQL sintético efímero en loopback. `RESERVAS_TEST_DATABASE_URL=... npm test` pasó 96 pruebas y omitió 1: el caso que exige Strapi real. En particular, `tests/payment-intents-api-postgres.test.mjs` pasó la carrera y la recuperación de respuesta perdida (1 aprobada; 1 omitida por falta de Strapi real). Los fixtures ahora incluyen una llave privada Wompi Sandbox ficticia, además de las llaves y secretos sintéticos existentes.

La verificación no aplica ni sustituye `20261124000100-preflight-wompi-transaction-uniqueness.js`: ese archivo permanece bajo `root:root` y su directorio fuente no es escribible para `ubuntu`. Tampoco se verificaron Redis, Wompi Sandbox, producción ni la entrega a una instancia de IwaGranja con HMAC compartido. Estos pasos siguen pendientes.

### Preflight e índice único en PostgreSQL temporal — 2026-11-24

La migración original se cargó en modo lectura y se ejecutó contra un esquema desechable PostgreSQL 16: el preflight aceptó valores únicos y varias filas sin ID; el índice único rechazó una asociación duplicada; sin índice, al insertar IDs repetidos, el preflight falló sin revelar el valor ni cambiar las filas. El índice se creó manualmente para esta comprobación. No se ejecutó Strapi ni la sincronización de `schema.json`; esa validación queda pendiente en un checkout con migraciones editable.

### Lease Redis aislado — 2026-11-24

Con Redis 7 efímero, dos adquisiciones concurrentes del helper de reintentos dejaron un solo dueño; después del vencimiento, la liberación del token antiguo no borró el lease sucesor. El contenedor fue detenido y eliminado. No se ejecutó el scheduler completo ni el worker frente a Strapi/Redis, por lo que la operación integrada sigue pendiente.

## Adenda de entorno integrado aislado — 2026-11-24

Se preparó `/tmp/codex-pagos-sandbox-20261124/` con copias editables de Reservas y Gallinero, PostgreSQL 16 con `reservas_test` y `gallinero_test_db`, Redis 7 y entornos con secretos sintéticos. Solo se publican `127.0.0.1:25433` (PostgreSQL), `127.0.0.1:26379` (Redis), `127.0.0.1:14337` (Strapi) y `127.0.0.1:3200` (Next). Los contenedores no tienen volumen y no se usó Docker Compose global. Las instrucciones para iniciar, inspeccionar y detener están en `/tmp/codex-pagos-sandbox-20261124/README.md`.

Strapi 5.51 inició correctamente sobre la copia y la base de prueba; `/admin` respondió 200. La sincronización física creó `pagos_wompi_transaction_id_unique_idx`. Una prueba SQL aislada verificó rechazo de ID Wompi duplicado, aceptación de varios `NULL` y rollback. El arranque también detectó y corrigió una referencia de columnas: los índices del outbox deben declarar `created_at`, no el nombre de atributo `createdAt`. Se actualizó `strapi/src/api/pago-evento/content-types/pago-evento/schema.json` y `tests/payment-index-preflight.test.mjs` quedó en 11/11.

Gallinero inició en el puerto 3200 y consultó PostgreSQL de prueba. Reservas firmó con HMAC la petición HTTP y recibió una fila sintética de pago aprobado junto con un evento `subscription_activated`; el helper de comparación, usando una muestra local sintética en memoria, devolvió `both_current_pages` y cero hallazgos. La ruta rechazó la petición sin firma (401) y aceptó la firmada (200). Esto prueba transporte, firma, consulta, formato y comparación, pero no una fila de pago persistida en Reservas.

Las claves de Wompi de las copias son ficticias, por lo que no pueden crear transacciones Sandbox oficiales. Siguen pendientes el histórico autorizado, credenciales oficiales de Sandbox, checkout completo, dos workers/scheduler sobre Strapi y la regresión integrada `ORD-`/`RSV-`. No se ejecutó ninguna acción de Producción.

### Nota de persistencia del sandbox — 2026-11-24

`docker inspect` confirmó volúmenes anónimos creados por las imágenes oficiales de PostgreSQL y Redis; los dos contenedores tienen `AutoRemove=true`, por lo que Docker borra sus volúmenes al detenerlos. No hay volúmenes persistentes/compartidos ni se usó infraestructura Docker Compose global. Las referencias anteriores a “sin volumen” describen que no existe persistencia duradera.

### Suite de Reservas y lease real del scheduler — 2026-11-24

Con el PostgreSQL 16 y Strapi 5.51 aislados activos, se creó un administrador y API token sintéticos solo en la base `reservas_test`; el token quedó en `/tmp/codex-pagos-sandbox-20261124/reservas-test-strapi-token`, modo 0600. La suite completa `npm test` de la copia `reservas-copy` pasó **98/98**, 0 fallidas y 0 omitidas. El test `payment-intents-api-postgres.test.mjs` comprobó carrera y recuperación contra PostgreSQL, además de la respuesta 201/409 de la ruta real de Strapi.

Dos llamadas simultáneas al handler autenticado `POST /api/pagos/reintentar-resultados` alcanzaron Strapi y Redis reales de prueba: el ganador devolvió 200 con conteos en cero, y el perdedor devolvió 202 con `alreadyRunning: true`. Esto confirma el lease Redis y la exclusión al nivel del endpoint, pero la cola no tenía un evento pendiente y no se envió un callback a Gallinero. La entrega durable con evento real, las recuperaciones ante timeout y el checkout oficial Wompi Sandbox siguen pendientes.

### Corrección: llaves oficiales Wompi Sandbox — 2026-11-24

La afirmación anterior de que solo había llaves ficticias disponibles queda corregida. El `.env` central `/home/ubuntu/negocio/.env` contiene las variables Wompi de prueba; se verificaron presencia y prefijos `pub_test_`/`prv_test_` sin revelar o guardar sus valores. La consulta autenticada a `GET https://sandbox.wompi.co/v1/merchants/info` respondió 200. Los tokens de aceptación estuvieron presentes en la respuesta y no se persistieron.

El handler real de creación de intentos en la copia temporal usó esas variables solo en memoria. La primera llamada respondió 201 y la repetición 200, con el mismo checkout; Strapi guardó `environment=test` en `reservas_test`. Se borró la fila de prueba. No se creó una transacción ni se invocó un webhook Wompi. Los archivos `.env.local` temporales conservan únicamente valores ficticios.

El checkout de prueba no debe procesarse hasta confirmar en el dashboard que la URL de eventos de Sandbox apunta a un receptor aislado; Wompi separa esa configuración de Producción y no se encontró su destino en el `.env`. También faltan los secretos HMAC compartidos de Reservas/IwaGranja en una instancia de prueba. El `APP_URL` central no se usó para la redirección local. R6 sigue en curso hasta probar estados de transacción, evento y retorno completos; no hubo cambio en Producción.

### Verificación integrada de worker y conciliación persistida — 2026-11-24

En `/tmp/codex-pagos-sandbox-20261124/`, el worker Astro de Reservas quedó escuchando en `127.0.0.1:4130` y entregó a Next de Gallinero un evento sintético que ya estaba persistido en el outbox de Strapi. La primera llamada se rechazó por allowlist (`callback_url_invalid`, HTTP 503); después de corregir el origen solo en el proceso de prueba, el reenvío autenticado del mismo evento obtuvo HTTP 200. La acción de reenvío y el cierre de revisión conservaron actor, motivo y evidencia sintéticos.

Gallinero guardó un pago aprobado de 56.715 COP en ambiente `test`, una activación aplicada y la suscripción `PRODUCTOR` activa. Se consultó el endpoint HMAC real y se cruzó la respuesta con el evento persistido de Strapi mediante `fetchIwaGranjaReconciliation` y `compareIwaGranjaWithReservasPage`. Resultado: una fila de Reservas, un pago y un evento de IwaGranja, `both_current_pages`, cero hallazgos.

El evento se preparó directamente como fixture sintética, por lo que no prueba el webhook firmado de Wompi ni una transacción oficial. Tampoco reemplaza la prueba de pérdida del acuse/caída del receptor con este scheduler, el monitoreo de guardia, el histórico autorizado ni la prueba `ORD-`/`RSV-` con datos persistidos. R4/R5 avanzan; el cierre global sigue pendiente de R1 y R6.

### Dependencias externas confirmadas — 2026-11-24

No hay una fuente histórica autorizada disponible y la URL de eventos Sandbox de Wompi todavía no está configurada. R1 conserva la implementación y pruebas locales, con la conciliación del histórico pendiente. R6 conserva las pruebas locales de intentos y entrega, pero no se debe iniciar una transacción oficial hasta confirmar que el dashboard de Sandbox notifica exclusivamente a un receptor de pruebas aislado.

### Revalidación de Strapi y conciliación tras reinicio — 2026-11-24

Se reiniciaron Strapi y Next desde las copias aisladas, sin reconstruir ni tocar Producción. Strapi respondió HTTP 200 en `/admin`; Next respondió HTTP 200 tras compilar el primer acceso. PostgreSQL confirmó en lectura que persisten el índice único de `wompi_transaction_id` y los índices del outbox basados en `created_at`. El helper de conciliación de Reservas consultó otra vez el evento persistido de Strapi y el reporte HMAC de Next y obtuvo `both_current_pages`, cero hallazgos, un registro en cada lado. La lectura inicial durante la compilación de Next fue transitoriamente `unavailable`; la consulta repetida tras la compilación terminó conectada.

### Límite de actualización R2 desde esquema previo — 2026-11-25

En la base sintética se confirmó que había 24 filas y cero IDs duplicados. Tras retirar únicamente la restricción única, el siguiente arranque de Strapi `develop` no abrió el puerto ni conectó a PostgreSQL durante varios minutos; se canceló antes de cualquier sincronización. Se restauró la restricción manualmente sin alterar filas. Un arranque posterior respondió normalmente y dejó presentes la restricción y los índices del outbox. La recreación automática desde el esquema previo no quedó demostrada.


### Resultado R2 en esquema previo y límite del checkout fuente — 2026-11-25

La prueba con 24 pagos sintéticos, 19 IDs Wompi y cero duplicados mostró que Strapi no recrea el índice único solo por iniciar desde el esquema JSON vigente. Una migración explícita añadida a la copia temporal creó y verificó pagos_wompi_transaction_id_unique_idx al arrancar; la tabla conservó sus 24 filas. La prueba unitaria de esa migración pasó en la copia.

El cambio aún no está instalado en este checkout: el sistema de archivos está montado en solo lectura y la carpeta strapi/database/migrations rechazó la escritura. R2 permanece pendiente aquí hasta aplicar la migración y la prueba en un checkout editable. No se cambiaron permisos ni propietarios.


### Alcance de cierre y aplazamientos — 2026-11-25

Por decisión del usuario, R2 es el único punto activo para el cierre actual. R6 se aplaza; el usuario reporta que la prueba externa ya pasó. R4 se aplaza. R1 y la conciliación histórica de R5 se aplazan por ausencia de fuente histórica. Esta nota supersede los estados anteriores para el alcance de trabajo vigente; no afirma que esos ensayos se hayan repetido localmente.


### Zona horaria de las adendas — 2026-11-24

Las adendas fechadas 2026-11-25 en esta sesión usan UTC del host. En hora local America/Bogota corresponden al 24 de noviembre de 2026.
