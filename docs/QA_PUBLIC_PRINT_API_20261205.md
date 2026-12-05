# QA — API pública de comanda PRINT (05/12/2026)

**Estado:** DESPLEGADO EN QA AISLADO, con el envío `PRINT` desactivado hasta certificación TU VERSO. **NO USAR EN PRODUCCIÓN**. Proyecto Railway QA `integrador-print-qa` (ID `be9c51c5-7234-423a-aed1-2f68404e5d45`), entorno `qa` (ID `38c0158d-bf8e-4e1b-bc4d-c996c64b3333`), servicio `integrador-print-api-qa`, PostgreSQL 18 aislado, dominio `https://integrador-print-api-qa-qa.up.railway.app`. Railway informó `SUCCESS` para el build de arranque y base inicializada (29 entradas de migración). **No se realizó smoke HTTP remoto por fallo DNS de esta herramienta.** Rama `qa/integrador-public-print-20261205`, origen producción `995579e09bce64776fd035280ebc562c4af81e78`.

## Contrato exacto implementado en la rama QA

```http
POST https://integrador-print-api-qa-qa.up.railway.app/api/v1/mobile/interactions/{interactionId}/print?appId=com.integrab2g.pollosb3&storeId={storeUUID}
Content-Type: application/json
X-Order-Access-Key: {UUID de seguimiento de la reserva}
Idempotency-Key: {UUID estable por solicitud; reutilizar en reintentos}
```

Cuerpo **único** permitido:

```json
{"documentType":"KITCHEN_ORDER","orderId":"UUID_DE_LA_RESERVA_CONFIRMADA"}
```

**No** enviar `form`, `fields`, `action`, cantidad, precio ni estado: el Integrador obtiene datos persistidos y rehúsa cualquier campo extra. La URI recibe `appId` y `storeId` por query, el cuerpo solamente `documentType` y `orderId`. El `interactionId` debe ser el de la reserva y coincidir con el vínculo certificado de TU VERSO.

### Respuestas

- **200:** `{"interactionId":"UUID","orderId":"UUID","documentType":"KITCHEN_ORDER","delivered":true,"messageId":"UUID","replayed":false}`.
- **200 replay:** mismos campos con `replayed:true` y el identificador de mensaje previo; no genera otro formulario.
- **202:** `{"interactionId":"UUID","orderId":"UUID","documentType":"KITCHEN_ORDER","delivered":false,"status":"IN_PROGRESS"}` si otro intento posee el lease de envío.
- **400:** identificadores, tipo de documento o cuerpo inválidos.
- **403:** falta clave válida o interacción S2S no autorizada / cerrada.
- **404:** referencia de pedido no encontrada dentro del tenant/app/sede/interacción/clave.
- **405:** método no admitido.
- **409:** la reserva está sin confirmar, sin pago verificado ni snapshot histórico.
- **422:** campos incompletos o superiores a límites de PRINT.
- **429:** control general de tasa.
- **503:** PRINT inactivo (predeterminado), TU VERSO no certificado, fallo de red / entrega incierta.

## Seguridad y fuente de verdad

La ruta se integra en `server/mobile-tuverso-routes.mjs`, que reutiliza la validación de tenant, app, sede y vinculación S2S. El módulo de endpoint es `server/mobile-print-api.mjs`.

Exige:
1. Pedido **programado** persistido en `mobile_scheduled_orders`, vinculado al `interactionId`, tenant/app/sede y a la huella de `X-Order-Access-Key` (**hash con dominio b3-reservation**).
2. `status=CONFIRMED`, `confirmed_at` presente y `payment_status=VERIFIED` o `DUE_AT_RECEIPT`.
3. `print_snapshot` versión 1, capturado en el servidor desde el catálogo al crear **nuevas reservas**, conservando nombres y cantidades. Precios y métodos de pago nunca pasan al FORM.
4. Credencial S2S obtenida exclusivamente de la vinculación autenticada del Integrador, interacción vigente, `externalReference` y ubicación exactos.
5. Dos controles `B3_PRINT_ENABLED=true` y `B3_PRINT_TUVERSO_CERTIFIED=true`. **Ambos por defecto desactivados**. No configurarlos sin certificación real del frontend y API PRINT de TU VERSO QA.

No se modifican endpoints Android/Web existentes; los clientes externos **no pueden enviar un FORM PRINT arbitrario**. No se modifica el estado comercial al solicitar, imprimir o reimprimir.

**Limitación explícita:** los pedidos inmediatos no tienen aún un registro definitivo de productos y confirmación comercial comparable al de `mobile_scheduled_orders`; el endpoint QA no los acepta. Reservas antiguas sin `print_snapshot` se bloquean de manera segura. La captura actual registra nombre y cantidad; el modelo público vigente no ofrece personalizaciones de productos, por lo que no se inventan.

## Esquema QA, idempotencia y recuperación

`server/migrations/029-mobile-print-qa.sql` crea aditivamente `print_snapshot` y `mobile_print_deliveries`. Este archivo no debe ejecutarse en producción sin autorización. `mobile_print_deliveries` aplica `PRIMARY KEY(tenant_id,interaction_id,order_id,document_type)` con estados `SENDING,RETRYABLE,DELIVERED`, lease de 2 minutos y `message_id` persistido.

`deterministicKitchenPrintKey()` genera el mismo UUID S2S para la misma empresa/interacción/pedido de cocina. Los reintentos usan esa misma clave, incluso ante errores temporales; se reintenta solo cuando un cliente vuelve a solicitar, **sin polling permanente**. Si el POST de TU VERSO entregó el mensaje pero se perdió la respuesta, el resultado queda incierto y el idempotency key de TU VERSO evita crear un segundo mensaje al reintentar. No afirmar E2E hasta certificar este contrato en QA.

## Mensaje interno hacia TU VERSO

```http
POST /api/v1/conversations/{interactionId}/messages
Authorization: Bearer {credencial S2S del Integrador}
Content-Type: application/json
Idempotency-Key: {UUID determinista por pedido}
```

```json
{
 "type":"FORM",
 "form":{
  "action":"PRINT",
  "title":"COMANDA - COCINA",
  "subtitle":"Pollos B3 · Nogales",
  "fields":[
   {"variable":"Pedido","value":"#AB12CD34"},
   {"variable":"Sede","value":"Nogales"},
   {"variable":"Modalidad","value":"Delivery · 2026-12-07 14:30"},
   {"variable":"Cliente","value":"Sandra García"},
   {"variable":"Productos","value":"3 x Pollo con papas"},
   {"variable":"Dirección","value":"Av. Los Nogales 482 · Santa Anita · Puerta negra"},
   {"variable":"Teléfono","value":"999999999"},
   {"variable":"Destino","value":"COCINA"}
  ]
 }
}
```

Ejemplo ilustrativo sintético, no mensaje real enviado. Máximo 10 campos; nombre ≤80, valor ≤500, título ≤180 y subtítulo ≤350. No se trunca un pedido.

## PowerShell QA

```powershell
$base="https://integrador-print-api-qa-qa.up.railway.app"
$appId="com.integrab2g.pollosb3"
$storeId="<UUID_SEDE>"
$interactionId="<UUID_INTERACCION>"
$orderId="<UUID_RESERVA_CONFIRMADA>"
$access="<UUID_CLAVE_RESERVA>"
$idem=[guid]::NewGuid().ToString()
$body=@{documentType="KITCHEN_ORDER";orderId=$orderId}|ConvertTo-Json -Compress
curl.exe -i -X POST "$base/api/v1/mobile/interactions/$interactionId/print?appId=$appId&storeId=$storeId" `
 -H "Content-Type: application/json" `
 -H "X-Order-Access-Key: $access" `
 -H "Idempotency-Key: $idem" `
 --data-raw $body
# Para reintentar, reutilizar $idem, $orderId y $interactionId.
```

## Pruebas y despliegue

En rama QA: `server/mobile-print-api.test.mjs` y `server/kitchen-print-form.test.mjs` cubren validación de contrato, fuente confiable, no impresión no confirmada, efectivo, scheduled, aislamiento e idempotencia; Dockerfile ejecuta únicamente pruebas focalizadas PRINT más el contrato S2S del FORM existente.

Se ejecutaron ocho verificaciones aisladas de lógica pura del módulo público (sin PostgreSQL ni TU VERSO reales); **las pruebas Node de integración, migración de base y envío remoto continúan pendientes de QA desplegado**. Se creó un proyecto Railway QA aislado con PostgreSQL 18. No se realizaron pruebas con pedidos comerciales ni cambios en producción.

### Activación QA segura

**Completado:** QA independiente creado, PostgreSQL 18 nuevo inicializado mediante `scripts/qa-bootstrap.mjs`, esquema base y migraciones 001–029 aplicados solo a QA; API desplegada con `SUCCESS`. Todavía corresponde hacer prueba HTTP externa de lectura, crear datos comerciales sintéticos autorizados dentro de QA y certificar TU VERSO QA. Certificar primero que TU VERSO QA API y frontend admitan PRINT; solo entonces habilitar ambas banderas en el Integrador QA. No copiar tokens productivos a un entorno de prueba.

**No modificar Android, Web Pollos B3 ni TU VERSO en esta tarea.** Su consumo actual no cambia; para utilizar PRINT deben implementar una llamada nueva solamente cuando se autorice y publique el endpoint operativo.

## Registro de despliegue QA

- Proyecto: `integrador-print-qa`; entorno: `qa`.
- Servicio: `integrador-print-api-qa` (`31c003ff-7482-4679-9e58-1c11c6f20dd9`).
- PostgreSQL: servicio `Postgres` (`c326b433-9469-482b-a1ee-be7de8832fcc`), versión 18, nueva base independiente con ledger de 29 filas y migración 029 incluida.
- Dominio: `https://integrador-print-api-qa-qa.up.railway.app`.
- Indicadores: `B3_PRINT_ENABLED=false`; `B3_PRINT_TUVERSO_CERTIFIED=false`; `TUVERSO_LIVE_REQUESTS_ENABLED=false`; sin credenciales S2S de producción.
- Migrador antiguo de PostgreSQL 17 retirado **solo del CMD de Dockerfile QA**; arranque `node server/index.mjs` tras el bootstrap exclusivo de QA.
- 13 tests focalizados pasaron en Railway; compilación React/TS correcta; Railway confirmó `SUCCESS` y log `listening 8080`.
- La URL pública no respondió en comprobación fuera de Railway por restricción de DNS en el ejecutor; no afirmar smoke HTTP validado.
