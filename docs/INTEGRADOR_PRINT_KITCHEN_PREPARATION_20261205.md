# Integrador — preparación segura de formulario de comanda PRINT (05-12-2026)

## Estado de implementación y bloqueo real

**Se implementa y prueba el contrato interno, pero NO se activa el envío automático.** El despliegue productivo de TU VERSO API consultado hoy en Railway es `fix/mobile-inbound-image-20261129`, commit `730199d13b50a2e3398f7f4dd0f40021634e633b`, estado SUCCESS. El frontend productivo es `fix/agent-close-pending-message-20261203`, commit `4bcf26f3c37bf777ec7b2ba66b2db95b408b57ca`. **Ninguno corresponde a las ramas PRINT** `feat/mobile-print-form-api-20261205` / `feat/mobile-print-form-ui-20261205`; estas siguen siendo candidatas sin certificación de producción. Se consultaron en modo lectura.

**Base Integrador:** `feat/integrador-catalog-videos-optin-20261201` commit `704d2567f14bba97e2cc532995cd1c845c873187`, Railway SUCCESS antes de intervenir.
**Rama de preparación:** `feat/integrador-print-kitchen-preparation-20261205`. La implementación no modifica Android, Pollos B3 Web ni TU VERSO.

## Incompatibilidad resuelta

La función `validMobileForm(form)` de `server/tuverso-mobile-connector.mjs` rechazaba cualquier clave fuera de `title, subtitle, imageUrl, fields`. Ahora permite **únicamente** `action:'PRINT'` adicional y opcional. `action` ausente mantiene el contrato previo. `action:'PRINT'` prohíbe imagen adjunta; se siguen rechazando 11 variables, valores vacíos, nombres duplicados (insensibles a mayúsculas), nombres mayores a 80 y valores mayores a 500, título mayor a 180 y subtítulo mayor a 350, acciones desconocidas o contenido ambiguo.

Los endpoints públicos de mensajes de Android y Web siguen pasando por `validClientForm`, que **no acepta `action`**: ningún cliente puede mandar comandas PRINT arbitrarias.

## Generador interno

Archivo `server/kitchen-print-form.mjs`:
- `kitchenPrintForm(order)`: recibe objeto estructurado y comprobado de pedido definitivo, devuelve un formulario `{action:'PRINT',title:'COMANDA - COCINA',subtitle,fields}`. No extrae texto de los formularios previos.
- `deterministicKitchenPrintKey({tenantId,interactionId,orderId})`: UUID v4 determinista de SHA-256, dominio `integrador:print:kitchen:v1`. Misma interacción/pedido/documento → misma clave S2S; pedidos distintos → claves diferentes.
- `createKitchenPrintMessage(order)`: empaqueta `{type:'FORM',idempotencyKey,form}`.

Validación: `status:'CONFIRMED'`, `confirmedAt` real y `paymentStatus:'VERIFIED'` o `'DUE_AT_RECEIPT'` (contra entrega). Si falta información, responde error de dominio **422** y **no envía**. No contiene precios ni comprobantes; los nombres y cantidades deben proceder de registros estructurados confiables. Preserva personalizaciones, direcciones y observaciones, compone campos hasta 500 caracteres y **rechaza** desbordamientos sin truncar; máximo 10 variables.

**Importante:** este módulo es una pieza preparada, **no una activación automática**. Ningún proceso de cron, WebSocket ni endpoint de Android/WEB lo invoca todavía. No hay migración nueva ni cambio al estado de pedidos. No se persiste ni envía ninguna comanda con este cambio.

## Contrato S2S real en el candidato TU VERSO

El modelo `mobileFormSchema` de `server/api/mobileInformationalForm.ts` en la rama de desarrollo de TU VERSO acepta `action:z.literal('PRINT').optional()`; `fields` tiene un máximo de diez, con `variable` 1–80 caracteres y `value` 1–500. El código de respuesta a formularios PRINT de `mobileQueueAttentionAdapter.ts` los considera **solo impresión**, y no permite responderlos como aceptación/rechazo.

**El Integrador usará el endpoint ya existente, sin crear uno nuevo:**

```http
POST /api/v1/conversations/{interactionId}/messages
Authorization: Bearer <credencial S2S existente>
Idempotency-Key: <UUID determinista por pedido e interacción>
Content-Type: application/json
```

Formato generado **solo en pruebas**, con valores ilustrativos:

```json
{
  "type":"FORM",
  "form":{
    "action":"PRINT",
    "title":"COMANDA - COCINA",
    "subtitle":"Pollos B3 · Nogales",
    "fields":[
      {"variable":"Pedido","value":"#10941"},
      {"variable":"Sede","value":"Nogales"},
      {"variable":"Modalidad","value":"Delivery · Inmediato"},
      {"variable":"Cliente","value":"Sandra"},
      {"variable":"Productos","value":"3 x 1/4 de pollo con papas · sin ensalada"},
      {"variable":"Dirección","value":"Av. Los Nogales 482 · Santa Anita · Puerta negra"},
      {"variable":"Teléfono","value":"999999999"},
      {"variable":"Observaciones","value":"2 pechos y 1 pierna"},
      {"variable":"Destino","value":"COCINA"}
    ]
  }
}
```

Otras modalidades del **mismo generador**: para delivery programado, `Modalidad: Delivery · 2026-12-07 14:30`; para recojo inmediato, `Modalidad: Recojo · Inmediato` sin Dirección; para efectivo contra entrega se exige `paymentStatus:DUE_AT_RECEIPT` con confirmación comercial definitiva, nunca pago adelantado. Estos son escenarios de pruebas, no comandas emitidas.

## Evento y automatización: condición pendiente

**No se ha identificado un evento de confirmación definitiva completo y uniforme para todas las modalidades.** El registro `mobile_scheduled_orders` contiene datos persistentes, pero `products` contiene el carrito con identificadores y cantidades; no preserva en ese registro todos los nombres históricos y personalizaciones al momento de confirmación. En pedidos inmediatos, `mobile_checkout_followups` administra estados de espera, expiración y avisos, pero no una fuente equivalente de detalle inmutable y decisión comercial definitiva verificable para los cuatro métodos de pago.

No es seguro disparar impresión por `status:'ACCEPTED'` técnico, primer FORM, confirmación del envío de segundo FORM, texto libre del agente o elección de efectivo. Esos eventos no demuestran por sí solos que el **pedido** esté definitivamente confirmado. Tampoco se permite generar una comanda a partir de textos del chat ni enviar un FORM PRINT a una versión S2S que todavía lo rechazaría.

Para completar sin tocar Android/Web debe verificarse que el Integrador reciba **evidencia estructurada y persistida** de la confirmación definitiva (incluyendo modalidades cash, Yape/Plin y pedidos programados), conservar el snapshot de productos completo, y construir un outbox duradero único por `tenant+app+store+interaction+order+documentType`. Un dispatcher vinculado a un evento preexistente puede gestionar reintentos S2S sin polling permanente adicional. El estado comercial debe permanecer confirmado aunque el envío PRINT falle. No programar despachos hasta contar con estas garantías.

## Contrato con Android y Pollos B3 Web

**No hay endpoints, cuerpos, headers, eventos WebSocket ni respuestas nuevos** para Android o Pollos B3 Web en esta preparación. Ambos siguen usando los contratos actuales de interacciones y FORM 1/2, con sus propias claves de acceso, sin enviar la propiedad `action`. No requieren nueva versión ni despliegue por esta preparación. Cualquier diseño de callback futuro debe certificarse antes de atribuirle una interfaz implementada.

## Pruebas focalizadas

- Formulario sin `action`: idéntico al contrato anterior.
- `PRINT` válido con 10 campos y campos opcionales.
- Rechazo de `action` desconocida, 11 campos, duplicados, imagen, datos inválidos.
- Generación de comanda con confirmación validada y `VERIFIED` / `DUE_AT_RECEIPT`.
- Rechazo explícito de pendiente, rechazado, cancelado, vencido y pago no verificado.
- Delivery, recojo, inmediato y programado.
- No pérdida silenciosa de productos/observaciones; UUID determinista por pedido.
- Solo pruebas del generador, del conector S2S y compilación Docker focalizada.
- **No hay prueba de envío automático E2E** porque el disparador no está implementado ni autorizado para producción.

## Pendiente para activar producción

1. Certificar y desplegar las ramas **API y frontend PRINT** de TU VERSO por separado (solo por su equipo).
2. Acordar/identificar el evento transaccional confiable de confirmación final y la persistencia inmutable de las líneas del pedido para modalidades actuales.
3. Completar la generación centralizada automática y outbox sin duplicados desde esos eventos, solo dentro del Integrador.
4. Ejecutar pruebas focalizadas y habilitar el envío tras verificar compatibilidad de ambos lados.

En esta entrega NO se activa automáticamente la comanda ni se despliega/edita ningún componente de TU VERSO, Android o Web Pollos B3.
