# Integrador — Imagen del agente TU VERSO hacia Android (30-11-2026)

## Incidencia y causa
Una imagen `OUTBOUND` originada en TU VERSO aparecía en Android solamente como «📷 Imagen».
Causa comprobada en el código productivo de partida `b7d6550`: `sanitizedData('conversation', ...)` de `server/tuverso-mobile-connector.mjs` convertía todos los mensajes a `{id,direction,text,createdAt}`, descartando `type:IMAGE` e `imageUrl` **antes** del validador de imágenes ya implementado. `server/mobile-agent-image-relay.mjs` sí conocía el formato seguro, pero no recibía los metadatos.

## Contratos exactos

TU VERSO → Integrador, mediante credencial S2S privada del tenant:

```http
GET https://api.tuverso.integra-b2g.com/api/v1/conversations/{interactionId}?limit=100
Authorization: Bearer <credencial S2S existente>
Accept: application/json
```

Respuesta canónica ilustrativa `data.messages[]`:
```json
{
  "id": "UUID_MENSAJE",
  "direction": "OUTBOUND",
  "type": "IMAGE",
  "text": "📷 Imagen",
  "imageUrl": "https://api.tuverso.integra-b2g.com/api/v1/mobile-agent-images/UUID_TENANT/UUID_IMAGEN?s=FIRMA_HEX_64",
  "createdAt": "2026-11-30T21:00:00.000Z"
}
```

Antes, la proyección del Integrador omitía `type` e `imageUrl`. Ahora los conserva para `OUTBOUND IMAGE` y deja los campos tradicionales de TEXT intactos, incluidos los mensajes históricos sin `type`. Las respuestas FORM permanecen bajo el contrato existente; no se reinterpreta aceptación, rechazo o pago.

Integrador → Android: **sin endpoint nuevo ni modificación Android**.

```http
GET https://integrador.integra-b2g.com/api/v1/mobile/interactions/{interactionId}/status?appId={appId}&storeId={storeId}
X-Order-Access-Key: <UUID privado del pedido>
```

Dentro de la respuesta `agentMessages[]`:
```json
{
  "id": "UUID_MENSAJE",
  "text": "📷 Imagen",
  "createdAt": "2026-11-30T21:00:00.000Z",
  "type": "IMAGE",
  "imageUrl": "https://api.tuverso.integra-b2g.com/api/v1/mobile-agent-images/UUID_TENANT/UUID_IMAGEN?s=FIRMA_HEX_64"
}
```

El Integrador no expone credenciales, no inventa `messageId`, no genera otro mensaje, no descarga ni vuelve a alojar la imagen. No se modifica el flujo Android → Integrador → TU VERSO, sus mensajes TEXT, formularios, comprobantes, pagos, pedidos, reservas ni cierres.

## URL, seguridad y retención
`verifiedAgentImageUrl` acepta exclusivamente HTTPS con host `api.tuverso.integra-b2g.com`, ruta `/api/v1/mobile-agent-images/{tenantUUID}/{imageUUID}`, exactamente un parámetro `s` hexadecimal de 64 caracteres y longitud máxima 520. Rechaza fragmentos, otros orígenes, otros parámetros y credenciales incrustadas. Una URL aceptada se **devuelve idéntica**, sin normalizar ni reconstruir la firma. La verificación criptográfica corresponde a TU VERSO.

El acceso al estado requiere el UUID de la interacción, `appId`, `storeId`, clave del pedido y comprobación S2S de la referencia/lugar; un cliente no puede consultar otras empresas o pedidos. Las imágenes permanecen en el almacenamiento original de TU VERSO, incluidas las vistas históricas autorizadas. No se registra la URL firmada completa.

## WebSocket, metadatos tardíos y cursores
La conexión móvil existente:
```
wss://integrador.integra-b2g.com/api/v1/mobile/interactions/{interactionId}/events/ws?appId={appId}&storeId={storeId}
X-Order-Access-Key: <UUID privado del pedido>
```

Para `MESSAGE_OUTBOUND`, envía `INTERACTION_UPDATED` sin incluir el contenido del mensaje. TU VERSO puede emitir el evento antes de finalizar los metadatos IMAGE; el Integrador agenda **un único** `INTERACTION_SYNC_REQUIRED` de reconciliación por interacción, en el temporizador WebSocket ya existente, sin consultas S2S adicionales ni polling nuevo. Android vuelve a leer la API de estado, que obtiene la representación canónica y puede actualizar el mismo `id` de mensaje.

El cursor WebSocket de eventos permanece sin modificación. La API REST de estado realiza una consulta nueva `GET /conversations/{id}?limit=100` sin cursor de mensajes persistido; por ello un mensaje antes recibido como texto no queda congelado por un cursor local. La paginación de historial más allá de esta ventana de 100 mensajes no forma parte de este cambio; no se promete lectura exhaustiva de más de 100.

## Logs y trazabilidad
Conservar logs existentes del WebSocket y lecturas S2S. No registrar datos personales, credenciales ni URL firmadas. La verificación específica usa el conteo de imágenes proyectadas y resultados de contrato en pruebas. No se añade logging del contenido de conversación.

## Pruebas focalizadas
- Contrato S2S: preservación exacta de `type`, `imageUrl`, `id`, `direction`, `text` y `createdAt`; TEXT antiguo sin tipo.
- Proyección pública: URL autorizada intacta, rechazo de URL arbitraria, mismo identificador durante actualización tardía y ningún duplicado.
- WebSocket: un evento inicial más una sola sincronización diferida, aislados entre conversaciones.
- Comprobaciones contiguas de TEXT, FORM, comprobantes y cierre mediante los tests ya existentes del build.

**Limitación de evidencia:** las pruebas automatizadas usan simulaciones sin credenciales de producción. La comprobación con una respuesta S2S **real** que contenga una imagen de agente, HTTP 200 de su URL firmada y visualización en teléfono requiere una interacción autorizada de prueba. No se declara aprobada antes de observarla.

## Rama y recuperación
Base productiva inicial: `b7d6550628f044b26bd0db01f4804f5c969de60a`.
Rama: `fix/integrador-tuverso-outbound-image-relay-20261130`.
No modifica código ni despliegues de TU VERSO o Android. La migración 027, almacenamiento existente e integración S2S de envío de imágenes entrantes se mantienen intactos.
