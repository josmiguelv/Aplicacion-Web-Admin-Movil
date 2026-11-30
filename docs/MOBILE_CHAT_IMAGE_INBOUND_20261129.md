# Integrador — imagen independiente del chat MOBILE_APP (29-11-2026)

## Alcance y estado
Este documento corresponde **solamente** a Administrador Web / Integrador. La rama introduce el contrato de envío binario desde clientes MOBILE_APP y su entrega S2S a TU VERSO. No modifica Android ni TU VERSO. El despliegue en Railway fue confirmado SUCCESS; la validación E2E con Android y un agente real sigue pendiente de una interacción de prueba autorizada.

> **Producción:** esta capacidad fue puesta en marcha por Railway mediante migración 027; confirmar el commit vigente y el estado SUCCESS en el servicio `integrador-admin` antes de desplegar otros cambios. La disponibilidad real Android → TU VERSO debe validarse con una interacción de prueba autorizada.

La implementación reutiliza `product_images.content BYTEA` en PostgreSQL persistente, el contexto `tenant/appId/storeId`, la credencial S2S existente, el cliente de mensajes y la infraestructura de firmas derivada de `INTEGRATION_MASTER_KEY`, pero mantiene registros independientes en `mobile_chat_images`. No se usa disco efímero de Railway ni se crean interacciones nuevas. El chat es independiente de FORM y comprobantes de pago.

## Contrato que debe consumir Android

```http
POST https://integrador.integra-b2g.com/api/v1/mobile/interactions/{interactionId}/chat-image?appId={appId}&storeId={storeId}
Content-Type: application/octet-stream
X-Order-Access-Key: {clave UUID privada de esta interacción}
Idempotency-Key: {UUID nuevo exclusivo de este mensaje}
X-Chat-Image-Text: Imagen adjunta
```

**Body:** bytes binarios reales JPEG, PNG o WebP (no JSON, no Base64, no multipart). `X-Chat-Image-Text` es opcional, hasta 500 caracteres sin controles. La clave de idempotencia debe conservarse para todos los reintentos del **mismo** archivo y texto; usar otra UUID para un mensaje nuevo. El endpoint está limitado a **5 MiB (5 × 1 048 576 bytes)** y rechaza archivos de otro tipo aunque el cliente declare un MIME falso. `interactionId` y `storeId` deben ser los de la compra ya existente.

Ejemplo PowerShell (para ejecutar solamente con una solicitud de prueba autorizada):

```powershell
$base = "https://integrador.integra-b2g.com"
$interactionId = "<interaction-uuid>"
$storeId = "<store-uuid>"
$appId = "com.integrab2g.pollosb3"
$access = "<x-order-access-key-uuid>"
$key = [guid]::NewGuid().ToString()
curl.exe -i -X POST "$base/api/v1/mobile/interactions/$interactionId/chat-image?appId=$appId&storeId=$storeId" `
  -H "Content-Type: application/octet-stream" `
  -H "X-Order-Access-Key: $access" `
  -H "Idempotency-Key: $key" `
  -H "X-Chat-Image-Text: Imagen adjunta" `
  --data-binary "@C:\imagenes\foto.jpg"
```

Respuesta 200 **únicamente después del acuse válido de TU VERSO**:

```json
{
  "interactionId": "UUID",
  "delivered": true,
  "messageId": "UUID",
  "imageId": "UUID",
  "type": "IMAGE",
  "replayed": false
}
```

Reintento de la misma imagen/texto y la misma clave: 200 con `replayed:true` si está confirmado en almacenamiento. Si TU VERSO respondió `created:false` por idempotencia, el integrador también devuelve `replayed:true` sin crear otro mensaje.

Errores: `400` identificadores o texto inválidos; `403` titularidad/credencial no autorizada; `404` interacción no encontrada; `405` método distinto de POST; `409` interacción ya cerrada, expiró, fue rechazada o clave reutilizada para contenido diferente; `413` archivo superior a 5 MiB; `415` Content-Type o binario real inválido; `429` límite de peticiones; `503` S2S, configuración o persistencia no confirmados. Un 503 **no** implica éxito; cliente debe conservar la misma clave para reintentar. Nunca crear un segundo mensaje por cambio de clave durante un reintento.

## Flujo interno
1. Autenticación por token de pedido, verificación del tenant/app/sede e interacción remota; estados terminales bloquean envío.
2. Lectura binaria acotada, identificación de formato por bytes y SHA-256 de contenido.
3. Bloqueo de asesoría por **clave de idempotencia de ese mensaje**; inserción transaccional de bytes en `product_images` y metadatos en `mobile_chat_images`, con unicidad por empresa/app/sede/interacción/clave.
4. Generación de capacidad HTTPS firmada `GET /api/v1/mobile/chat-images/{imageId}?s={signature}` (firma HMAC propia, distinta de comprobantes). La URL no incluye bearer ni X-Order-Access-Key.
5. S2S: `POST /api/v1/conversations/{interactionId}/messages`, headers `Authorization: Bearer <S2S>`, `Idempotency-Key`, JSON `{"type":"IMAGE","imageUrl":"https://integrador.integra-b2g.com/api/v1/mobile/chat-images/UUID?s=...","text":"Imagen adjunta"}`; `text` opcional.
6. En fallos transitorios del transporte o HTTP 502/503/504 se permite **un** reintento interno con la misma UUID tras 150 ms; otras respuestas no se reintentan automáticamente. El cliente puede reintentar con la misma UUID después de un error.\n7. Confirmación local únicamente tras `messageId` UUID y acuse S2S. Los reintentos conservan el mismo `imageId`, URL e idempotencia.

El media GET sirve `Content-Type` verificado, `nosniff`, `no-store`, `Content-Disposition:inline`. El archivo reside en PostgreSQL, de modo que sobrevive reinicios/despliegues. Las capacidades de acceso no expiran arbitrariamente para no romper el historial: su retención queda ligada a la conservación del historial y requiere borrado explícito coordinado (no hay política automática de limpieza). No compartir enlaces firmados ni registrarlos completos. Sin antivirus externo instalado: la defensa actual es tamaño acotado, cabeceras binarias permitidas, aislamiento, servido sin ejecutar contenido y rechazo de SVG/archivos arbitrarios; no afirmar que existe análisis antimalware profundo.

## Eventos y rendimiento
`MOBILE_CHAT_IMAGE_RECEIVED`, `MOBILE_CHAT_IMAGE_VALIDATED`, `MOBILE_CHAT_IMAGE_STORED`, `MOBILE_CHAT_IMAGE_TUVERSO_REQUEST`, `MOBILE_CHAT_IMAGE_TUVERSO_RESPONSE`, `MOBILE_CHAT_IMAGE_CONFIRMED`, `MOBILE_CHAT_IMAGE_FAILED`. Se registra `interactionId`, `correlationId` (UUID idempotencia), `durationMs` y HTTP cuando aplica; nunca bearer, bytes, texto ni URL firmada. Los locks se limitan a un mensaje concreto, no a todos los chats.

El WebSocket existente del Integrador anuncia cambios remotos de agente y cierre; **no se añade un evento específico para el IMAGE entrante**. El resultado del envío de Android está confirmado por el HTTP 200 y su `messageId`. Reutilizar el mismo flujo de historial/WS de la aplicación, sin introducir canales alternativos.

## Migración y despliegue
Migración aditiva exclusiva Integrador: `027-mobile-chat-images.sql`. Ledger con SHA-256; no cambiar 001–026. Aplicar después de 025 y 026 vía `scripts/apply-acceptance-settings-migration.mjs 027-mobile-chat-images.sql` y comprobar `/health/ready`. Si hay error en build, pruebas focalizadas o migración, mantener el commit productivo previo y no publicar el candidato.

Pruebas relevantes: `node --test server/mobile-chat-image.test.mjs`; `node --test --test-name-pattern='chat image' server/mobile-tuverso-routes.test.mjs`; `node --test --test-name-pattern='IMAGE S2S' server/tuverso-mobile-connector.test.mjs`; compilación `pnpm build`. Las pruebas no realizan transacciones de pago reales. Para una verificación E2E real utilizar un pedido de prueba autorizado, sin afectar sesiones de clientes.
