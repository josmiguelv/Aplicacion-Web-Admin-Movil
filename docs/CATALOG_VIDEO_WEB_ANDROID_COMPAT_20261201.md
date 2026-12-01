# Integrador — Videos de productos, combos y promociones (01-12-2026)

## Ámbito y arquitectura verificada
**Solo** `josmiguelv/Aplicacion-Web-Admin-Movil`. Rama productiva de partida `fix/integrador-tuverso-outbound-image-relay-20261130`, commit `3a3acc66df915c20f3f87b0083e0b3dfc1765d6a`. No se modifican Web Pollos B3, Android ni TU VERSO.

Dos consumidores comparten `GET /api/v1/mobile/config?appId=com.integrab2g.pollosb3`. La Web actual consulta la URL en `client/src/lib/storefront/mobile-config.ts` y normaliza productos en `mobile-config-adapter.ts`: hoy **no solicita ni conserva `media`**. La app Android consume la API histórica y mantiene sus fotografías. No se altera el esquema comercial, ni el versionamiento ni los endpoints de pedidos y pagos.

Railway `integrador-admin` no tiene volumen multimedia montado ni bucket asociado. Su PostgreSQL 17, servicio `postgres-17`, sí utiliza volumen persistente. Para evitar servicios externos y binarios grandes, la primera fase admite **solo MP4 optimizados de hasta 2 MiB** en `catalog_video_assets.content BYTEA` con cuota estricta por archivo. No se introduce servicio nuevo de pago. Si aumentan tamaños o volumen de tráfico, evaluar almacenamiento de objetos/CDN por separado antes de levantar este límite. La respuesta JSON **nunca** contiene bytes ni Base64.

## Contrato de consumo que deberá implementar la Web (después de esta entrega)
```http
GET https://integrador.integra-b2g.com/api/v1/mobile/config?appId=com.integrab2g.pollosb3&includeVideo=true
Accept: application/json
```

- `appId`: obligatorio, app registrada.
- `includeVideo=true`: opcional, consentimiento explícito para recibir metadatos de videos; `false` o ausencia conserva respuesta Android sin `media`.
- Sin bearer, cookies ni encabezados nuevos para el catálogo público.
- `Content-Type: application/json`, `Cache-Control: no-store`, CORS público existente para la configuración.
- `revision` es el contador del catálogo publicado. Cambios de multimedia se incorporan al confirmar el mismo paso de **Publicar cambios** existente. Ninguna compilación Web/Android es necesaria para cambios posteriores del catálogo.

**Producto con video habilitado y publicado**: estructura conforme al serializador implementado, con valores *ilustrativos* (no corresponden a productos comerciales reales, porque no se cargaron videos en producción durante las pruebas):

```json
{
  "id": "UUID_PRODUCTO",
  "name": "Producto del catálogo",
  "category": "Combos",
  "image_url": "/api/v1/mobile/images/UUID_FOTO",
  "pricePen": 30,
  "media": {
    "videoUrl": "https://integrador.integra-b2g.com/api/v1/mobile/videos/UUID_VIDEO?v=UUID_VIDEO",
    "videoEnabled": true,
    "posterUrl": "https://integrador.integra-b2g.com/api/v1/mobile/images/UUID_FOTO",
    "mimeType": "video/mp4",
    "width": 960,
    "height": 720,
    "aspectRatio": "4:3",
    "durationSeconds": 7,
    "sizeBytes": 800000
  }
}
```

**Producto sin video**, o video deshabilitado: el campo `media` se **omite** en la respuesta (no se expone URL), incluso usando `includeVideo=true`. Ejemplo de la forma de contrato:

```json
{"id":"UUID_PRODUCTO","name":"Producto del catálogo","category":"Platos","image_url":"/api/v1/mobile/images/UUID_FOTO","pricePen":20}
```

**Promociones**: cada elemento de `promotions[]` puede incluir `media` con la misma estructura. Una promoción puede asociar su **propio video**; si no tiene asignación, hereda el video publicado del producto o combo seleccionado. Si la asignación propia está deshabilitada, no expone video de promoción y se usa imagen. `promotions[].product.imageUrl` y `products[].image_url` se conservan exactamente como antes.

**Android**: la misma API **sin** `includeVideo=true` elimina `media` de `products[]`, `promotions[]` y del producto anidado; se conserva el esquema histórico, incluido `product:null` en promociones antiguas. Otros endpoints comerciales que incluyen productos también usan la proyección sin video. Android no necesita actualización ni descargará videos.

## Recursos de video
```http
GET /api/v1/mobile/videos/{videoUUID}?v={videoUUID}
HEAD /api/v1/mobile/videos/{videoUUID}?v={videoUUID}
Range: bytes=0-1023
Origin: https://pollosb3.com
```

El video se entrega únicamente después de publicarlo en un catálogo, con `Content-Type: video/mp4`, `Accept-Ranges: bytes`, `Cache-Control: public,max-age=31536000,immutable`, `X-Content-Type-Options: nosniff`. GET completo: `200`; rango válido: `206` con `Content-Range`; rango inválido: `416`. Se admite un rango a la vez. CORS de video permite `https://pollosb3.com` y `https://www.pollosb3.com`; no añade CORS para otros orígenes. La firma de URL no se necesita para un catálogo público, pero el UUID es inmutable y solo se habilita GET tras publicación. La versión `?v={UUID}` cambia automáticamente si se reemplaza el archivo.

El backend no modifica ni reproduce videos en el navegador. La Web deberá usar la misma caja fija de relación **4:3**, con ajuste de contenido sin distorsionar ni recortar el producto. Si `media.videoUrl` está ausente, el video tarda, hay error de reproducción o autoplay es rechazado, debe conservar visible `image_url`. La Web controla `muted`, `playsInline`, `loop`, `preload` y reproducción diferida.

## Contratos de administración (sesión existente)
Base: `/api/admin/tenants/{tenantUUID}/catalog-videos/{products|promotions}/{targetUUID}`.

| Método | Operación | Cuerpo | Respuesta |
|---|---|---|---|
| GET | Consultar video asociado | Ninguno | `200` con `videoId,enabled,width,height,durationSeconds,sizeBytes` o `videoId:null` |
| POST | Cargar/reemplazar | bytes MP4, `Content-Type: video/mp4` | `201`, devuelve `videoId,enabled,mimeType,width,height,codec,durationSeconds,sizeBytes,aspectRatio,recommended,previewUrl` |
| PUT | Publicar/deshabilitar | JSON `{"enabled":true/false}` | `200`, `videoId,enabled` |
| DELETE | Retirar vinculación | Ninguno | `200`, `{"removed":true}` |
| GET /preview | Vista previa autenticada | Ninguno; admite Range | 200/206, MP4 con `private,no-store` |

Las operaciones requieren sesión administrativa de la empresa, cookie `b3sid` HttpOnly y protección de origen para escrituras; no contienen credenciales en URLs. La asociación siempre se verifica contra producto o promoción del tenant, y requiere **fotografía principal existente**. La fotografía no se modifica en ninguna de estas operaciones.

`POST` comprueba bytes reales del contenedor MP4 progresivo (`moov` anterior a `mdat`), pista única H.264 AVC (`avc1` y `avcC`), sin pista de audio y duración entre 0.5 y 15 segundos. Tamaño 1–2 MiB. Se recomiendan 960 × 720 px (4:3), duración 6–8 s, 500 KB–1 MB, sin franjas negras. No se recorta ni transcodifica: fuera de la recomendación dimensional se avisa en el panel; fallos de códec, audio, formato, duración inadmisible y tamaño se rechazan.

Errores principales: 400 configuración inválida; 403 otro tenant/sesión/origen; 404 producto, promoción o video inexistente/no publicado; 405 método; 409 fotografía faltante; 413 supera 2 MiB; 415 MIME/estructura/códec/pistas inválidos; 416 HTTP Range no satisfacible; 500 o 503 error transitorio. Los cambios no alteran stock, precio, carrito, pedidos ni pagos.

## Seguridad, ciclo de vida y consumo
Los bytes se guardan de forma inmutable en PostgreSQL persistente. Reemplazar crea un `videoUUID` nuevo y cambia la asociación dentro de una transacción. Retirar no elimina imágenes ni datos del producto y **no borra binarios publicados previamente**, para no romper clientes con URL antigua. Archivos sin publicación y sin referencias se limpian al reemplazar o retirar. No se borran archivos compartidos. No se usa disco efímero ni Base64.

Impacto máximo por archivo: 2 MiB en disco; cada solicitud Range lee el archivo como máximo 2 MiB en memoria de la API (volumen acotado). Los bytes no salen en el catálogo, Android no los descarga y no se realizan conversiones CPU-intensivas. La CDN o almacenamiento de objetos será necesaria si la biblioteca/transferencia crece considerablemente; no se contratan servicios nuevos aquí. Las políticas de retención de videos ya publicados requieren decisión explícita de negocio para retirar recursos históricos.

## Comandos PowerShell de verificación
```powershell
$base="https://integrador.integra-b2g.com"
$appId="com.integrab2g.pollosb3"
$legacy=Invoke-RestMethod "$base/api/v1/mobile/config?appId=$appId"
$web=Invoke-RestMethod "$base/api/v1/mobile/config?appId=$appId&includeVideo=true"
$legacy.products | Select-Object -First 1 id,name,image_url
$web.products | Select-Object -First 1 id,name,image_url,media
# Debe ser 0 para Android, independientemente de videos publicados:
@($legacy.products | Where-Object { $_.PSObject.Properties.Name -contains 'media' }).Count

# Para un video PUBLICADO REAL, sustituir por videoUrl devuelta por la API:
$videoUrl="<videoUrl-del-catalogo>"
curl.exe -I "$videoUrl"
curl.exe -i -H "Range: bytes=0-1023" -H "Origin: https://pollosb3.com" "$videoUrl" -o NUL
```

Para subir desde consola usar una sesión administrativa autorizada (nunca publicar cookies):

```powershell
curl.exe -X POST "$base/api/admin/tenants/<TENANT_UUID>/catalog-videos/products/<PRODUCT_UUID>" `
 -H "Content-Type: video/mp4" -H "Origin: https://<DOMINIO_ADMIN>" `
 -H "Cookie: b3sid=<SESION_ADMIN>" --data-binary "@C:\videos\producto.mp4"
```

## Estado de las pruebas / evidencia
Las pruebas sintéticas cubren MP4 válido/incorrecto, pista de audio, duración, tamaño, rechazo, publicación opcional, proyección Android, producto, promoción, reemplazo, eliminación, tenant, CORS, caché, HEAD/Range 206/416, aislamiento y conservación de imagen. El build `pnpm build` confirma compatibilidad TypeScript/React. Se evita modificar productos comerciales reales. No se puede presentar una **respuesta real con video de Pollos B3** ni certificar reproducción real sin que el administrador publique un video autorizado; los ejemplos superiores están etiquetados como ilustrativos.

## Qué debe hacer el agente de la Web Pollos B3
Consulta **solo en modo lectura** usada para inspección: `client/src/lib/storefront/mobile-config.ts` deberá solicitar `includeVideo=true`, incluida la ruta de proxy en desarrollo. `mobile-config-adapter.ts` deberá conservar `media` en el modelo `B3Product`; la carta actualmente tiene lógica de video ilustrativo/hardcoded, no reproduce automáticamente cualquier `media.videoUrl`. En la Web —en su propio proyecto y en otra solicitud— adaptar el selector de medio a cada producto, no el contenedor. **Ningún archivo de la Web se modifica en este trabajo**.
