# INTEGRA B2G — API pública PRINT (producción, 05/12/2026)

## Estado operativo y precaución

La ruta `/print` se instala con la versión de producción del Integrador **DESACTIVADA** mediante `B3_PRINT_ENABLED=false` y `B3_PRINT_TUVERSO_CERTIFIED=false` hasta certificar la API y el frontend PRINT de TU VERSO. **Mientras esté desactivada, las peticiones devuelven HTTP 503; no es una API funcional para clientes todavía.** No se debe prometer que se imprimirá hasta la certificación.

Solo acepta **pedidos programados registrados** como `mobile_scheduled_orders`, confirmados, con snapshot de catálogo recogido al crear el pedido tras esta migración. Los pedidos inmediatos y reservas previas sin snapshot no se pueden imprimir. La impresión no altera pagos ni estados comerciales. El endpoint no acepta variables arbitrarias ni permite imprimir un documento sin referencia al pedido.

## Petición exacta

```http
POST https://integrador.integra-b2g.com/api/v1/mobile/interactions/{interactionId}/print?appId=com.integrab2g.pollosb3&storeId={storeUUID}
Content-Type: application/json
X-Order-Access-Key: {UUID de acceso original del pedido programado}
Idempotency-Key: {UUID estable por solicitud; reutilizar en todos los reintentos}
```

Cuerpo JSON único permitido:

```json
{"documentType":"KITCHEN_ORDER","orderId":"UUID_DE_RESERVA_PROGRAMADA_CONFIRMADA"}
```

`interactionId`, `orderId`, `storeId` y las claves son UUID. El `appId` identifica la app; `documentType` solo admite `KITCHEN_ORDER` en esta versión. La clave de acceso se valida contra un hash almacenado, junto con tenant/app/sede/interacción. La credencial S2S de TU VERSO nunca se expone a la aplicación consumidora.

**Ejemplo PowerShell (solo tras habilitar PRINT):**

```powershell
$base="https://integrador.integra-b2g.com"
$appId="com.integrab2g.pollosb3"
$storeId="<UUID_SEDE>"
$interactionId="<UUID_INTERACCION_TUVERSO>"
$orderId="<UUID_PEDIDO_PROGRAMADO>"
$accessKey="<UUID_X_ORDER_ACCESS_KEY>"
$idem=[guid]::NewGuid().ToString() # CONSERVAR ESTE UUID en reintentos
$body=@{documentType="KITCHEN_ORDER";orderId=$orderId}|ConvertTo-Json -Compress
Invoke-RestMethod -Method POST -Uri "$base/api/v1/mobile/interactions/$interactionId/print?appId=$appId&storeId=$storeId" `
 -Headers @{"X-Order-Access-Key"=$accessKey;"Idempotency-Key"=$idem} `
 -ContentType "application/json" -Body $body
```

## Respuestas previstas desde el código

- `200` con `{"interactionId":"UUID","orderId":"UUID","documentType":"KITCHEN_ORDER","delivered":true,"messageId":"UUID","replayed":false}` tras aceptación S2S.
- `200` con `replayed:true` si el documento ya fue enviado; devuelve el mismo `messageId`.
- `202` con `delivered:false,status:"IN_PROGRESS"` si otro intento está procesando ese documento.
- `400` cuerpo/formato/UUID incorrectos, `403` clave de acceso inválida o interacción no autorizada, `404` pedido ajeno/inexistente, `405` método incorrecto, `409` pedido sin confirmación comercial o sin snapshot, `422` contenido que no cabe en límites, `429` control de tasa, `503` PRINT inactivo o error transitorio.
- `503` cuando las dos banderas de activación no están en `true`: **estado esperado inicialmente en producción**.

No enviar `action`, `form`, `fields`, precios ni datos de cliente al endpoint público. El Integrador los construye solo desde datos estructurados.

## Formulario generado hacia TU VERSO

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

**Datos sintéticos ilustrativos**, no una comanda real. Campos opcionales según modalidad: dirección, teléfono y observaciones. Si el detalle de productos ocupa varios campos se generan `Productos 1`, `Productos 2`, etc., con un máximo de 10 variables por FORM; nombre máximo 80 caracteres, valor máximo 500, título 180 y subtítulo 350. Nunca se trunca información.

## Seguridad e idempotencia

`mobile_print_deliveries` guarda un único documento por empresa, interacción, pedido y `KITCHEN_ORDER`; idempotencia S2S determinista con SHA-256; en fallos transitorios se mantiene `RETRYABLE` y no se alteran los estados comerciales. No hay envío automático ni worker de impresión; el cliente debe solicitar el documento explícitamente. El agente de TU VERSO imprimirá/reimprimirá cuando su frontend compatible esté desplegado.

## Checklist antes de habilitar a terceros

1. Certificar en TU VERSO productivo que el endpoint de mensajes S2S admite `FORM.action=PRINT` y que el agente visualiza y puede imprimir/reimprimir sin cambiar el estado comercial.
2. Crear un pedido programado de prueba autorizado y confirmarlo, verificar que conserva `print_snapshot`, medios de pago y asociación `interactionId`.
3. Activar **ambas** variables `B3_PRINT_ENABLED=true` y `B3_PRINT_TUVERSO_CERTIFIED=true` solo después de certificar TU VERSO.
4. Ejecutar prueba real, reintento con mismo `Idempotency-Key` y verificación de no duplicados.
5. Entregar el contrato público a las aplicaciones consumidoras; no compartir el Bearer S2S.

La creación y cierre de interacciones, formularios tradicionales, imágenes, pagos y flujo Android/Web existentes no cambian. 
