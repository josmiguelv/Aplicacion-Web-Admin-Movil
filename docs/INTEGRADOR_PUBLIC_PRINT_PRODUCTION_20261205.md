# INTEGRA B2G — API pública PRINT como puente S2S

**Contrato:** integraciones MOBILE_APP autorizadas por app/sede/interacción.
**Fecha:** 05/12/2026.
**Estado de activación:** la ruta no utiliza banderas de habilitación. Cuando una aplicación autorizada envía un FORM PRINT válido, el Integrador lo reenvía inmediatamente a TU VERSO; cualquier error del receptor se comunica al cliente. La visualización/impresión efectiva depende del soporte de TU VERSO.

## Principio innegociable

El **Integrador no interpreta el formulario, no calcula pedidos, no valida pagos, no consulta estados comerciales y no genera las variables**. La aplicación externa compone el documento. El Integrador actúa exclusivamente como **puente autenticado**: valida tenant/app/sede y la posesión de la interacción, el formato básico de la carga, los límites de transporte y la clave de idempotencia; después reenvía el mismo `FORM PRINT` a TU VERSO.

Los pedidos, estados y pagos son responsabilidad de cada aplicación consumidora. Las variables pueden llamarse como cada aplicación necesite.

## Endpoint

```http
POST https://integrador.integra-b2g.com/api/v1/mobile/interactions/{interactionId}/print?appId={appId}&storeId={storeUUID}
Content-Type: application/json
X-Order-Access-Key: {UUID de la clave original con la que fue creada la interacción}
Idempotency-Key: {UUID estable de esta solicitud de PRINT}
```

**El Integrador utiliza `X-Order-Access-Key` como credencial de titularidad de la interacción; su nombre histórico no obliga a que PRINT consulte un pedido ni que el formulario sea una comanda.** Para esta versión se requiere interacción existente autorizada por la vinculación `ORDER_REQUEST` de la aplicación/sede. No se crean nuevas interacciones para imprimir.

## Solicitud: FORM completo desde el cliente

```json
{
 "type":"FORM",
 "form":{
  "action":"PRINT",
  "title":"COMANDA - COCINA",
  "subtitle":"Pollos B3 · Nogales",
  "fields":[
   {"variable":"Pedido","value":"B3-10941"},
   {"variable":"Productos","value":"3 x pollo a la brasa"},
   {"variable":"Observaciones","value":"sin ensalada"}
  ]
 }
}
```

`type` solo admite `FORM`; `form.action` solo `PRINT`. `title` no vacío, máximo 180 caracteres; `subtitle` opcional, máximo 350; `fields` de **1 a 10 variables** con etiquetas no vacías y únicas (sin distinguir mayúsculas), cada nombre de hasta 80 caracteres y valor de hasta 500. No se admiten `imageUrl`, botones, precios interpretados por el Integrador, ni claves adicionales. Se rechazan caracteres de control. Los nombres/valores se recortan solo de espacios exteriores y el contenido no se interpreta. Valores extensos deben ser divididos por la aplicación sin exceder diez variables.

La API **NO** acepta `orderId` ni `documentType` como sustitutos del `FORM` solicitado; el diseño anterior basado en la base de pedidos queda retirado.

## Respuesta

Tras confirmación S2S:

```json
{
 "interactionId":"UUID_INTERACCION",
 "messageId":"UUID_MENSAJE",
 "delivered":true,
 "type":"FORM",
 "action":"PRINT",
 "replayed":false
}
```

HTTP `201` cuando TU VERSO informa creación, `200` si se trata de una confirmación de replay. `replayed` proviene de `created:false` informado por TU VERSO; el puente no almacena un ledger de documentos. En reintentos del mismo documento, la aplicación usa el mismo `Idempotency-Key` y mismo contenido; la garantía de no duplicación depende del contrato de idempotencia S2S de TU VERSO.

- `400`: identificadores, payload o formato incorrecto
- `403`: clave de interacción inválida, app/sede no autorizada o vínculo de TU VERSO no coincidente
- `404`: interacción no encontrada por TU VERSO
- `405`: método incorrecto
- `409`: TU VERSO rechaza por conflicto (p. ej. idempotencia/conversación)
- `422`: variable inválida o repetida
- `429`: límite de solicitudes
- `503`: feature no certificada, receptor no disponible o respuesta S2S incierta

**Sin controles de activación:** el Integrador no consulta `INTEGRADOR_PRINT_ENABLED` ni `INTEGRADOR_PRINT_TUVERSO_CERTIFIED`; dichas variables no forman parte del contrato. La autenticación, la estructura del FORM y la idempotencia permanecen obligatorias.

## Ejemplo PowerShell para integradores

```powershell
$base="https://integrador.integra-b2g.com"
$appId="com.integrab2g.pollosb3"
$storeId="<UUID_SEDE>"
$interactionId="<UUID_INTERACCION_EXISTENTE>"
$accessKey="<UUID_CLAVE_ORIGINAL_INTERACCION>"
$idem=[guid]::NewGuid().ToString()
$payload=@{
 type="FORM"
 form=@{
  action="PRINT"
  title="COMANDA - COCINA"
  subtitle="Pollos B3"
  fields=@(
   @{ variable="Pedido"; value="B3-10941" }
   @{ variable="Productos"; value="3 x pollo a la brasa" }
  )
 }
} | ConvertTo-Json -Depth 8 -Compress
Invoke-RestMethod -Method POST `
 -Uri "$base/api/v1/mobile/interactions/$interactionId/print?appId=$appId&storeId=$storeId" `
 -Headers @{"X-Order-Access-Key"=$accessKey;"Idempotency-Key"=$idem} `
 -ContentType "application/json" -Body $payload
# Un reintento utiliza $idem original, la misma URL y el mismo $payload.
```

## Integración interna con TU VERSO

```http
POST /api/v1/conversations/{interactionId}/messages
Authorization: Bearer {credencial S2S interna}
Idempotency-Key: {UUID del cliente, sin modificación}
Content-Type: application/json
```

Se reenvía solo `{"type":"FORM","form":{...}}`, sin `orderId`, `documentType`, precios ni conversiones de negocio. La respuesta HTTP se adapta al contrato público sin revelar credenciales ni datos internos.

## Limitaciones y compatibilidad

- Para llamadas de PRINT no se necesita catálogo publicado ni horarios de sede, pero sí un appId habilitado, empresa activa, sede perteneciente al mismo tenant y vinculación S2S autorizada.
- Se valida la referencia externa y la ubicación S2S de la interacción, sin consultar ni modificar un pedido.
- No hay cambios en Android, Web Pollos B3 ni TU VERSO como parte de este ajuste.
- La antigua migración 029 ya aplicada a PostgreSQL productivo permanece **sin rollback destructivo** por seguridad; sus tablas y columna dejan de ser utilizadas por el endpoint PRINT.
- El snapshot de impresión añadido antes al flujo de reservas ha sido retirado.
- La API pública reenvía solicitudes autenticadas sin controles de activación. La visualización/impresión efectiva requiere que TU VERSO API y frontend admitan `FORM action=PRINT`. No se ha certificado todavía una impresión real de extremo a extremo.
