import {createHash,timingSafeEqual} from 'node:crypto'
import {decryptCredential} from './integration-crypto.mjs'
import {checkAvailability,connectionMode} from './tuverso-client.mjs'
import {createMobileInteraction,readMobileInteraction,readMobileInteractionMessages,sendMobileInteractionMessage,closeMobileInteractionCommunication,mobileInteractionMode} from './tuverso-mobile-connector.mjs'
import {calculateOrderCart} from './mobile-order-availability.mjs'
import {recordInteractionAcceptance,interactionAcceptanceStatus} from './tenant-order-acceptance.mjs'
import {validReceiptImageUrl} from './payment-receipt-validation.mjs'
import {projectVerifiedAgentChatMessages} from './mobile-agent-image-relay.mjs'
import {createPublicPrintHandler} from './mobile-print-api.mjs'
import {chatImageMime,readChatImageBody,chatImageCapabilityPath} from './mobile-chat-image.mjs'
import {receiptCapabilityPath,receiptIdFromCapabilityUrl,receiptSignature} from './receipt-access.mjs'
import {bindPersonalDevice,beginCheckoutPayment,readCheckoutPayment,closeCheckoutPayment,checkoutSessionState} from './mobile-checkout-followups.mjs'

const VALID_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const APP=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/
const fail=(code,message)=>Object.assign(new Error(message),{code})
const validText=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\x00-\x1f]/.test(value)
const plainObject=value=>value&&typeof value==='object'&&!Array.isArray(value)
const safeError=error=>Number.isInteger(error?.code)&&error.code>=400&&error.code<=599?error.code:503
// Only upstream TU VERSO can confirm a scope failure. Never rely on cached scopes.
const remoteAuthStatus=remote=>[401,403].includes(remote?.httpStatus)?remote.httpStatus:503
// Technical PENDING may coexist with commercial acceptance already handled in Android.
// Only reject terminal or closed conversations; never infer approval from agent text.
function receiptCommunicationAllowed(interaction){
 return ['PENDING','ACCEPTED'].includes(interaction?.status)&&
  !['CLOSED','RESOLVED'].includes(interaction?.operationalConversationStatus)
}
const counter=new Map()
const CANCEL_NOTICE='[Pollos B3 · Sistema] El cliente decidió modificar los productos. Esta solicitud de compra queda cancelada; no preparar ni cobrar. El asesor puede cerrar la atención.'
const CANCEL_PURCHASE_NOTICE='[Pollos B3 · Sistema] El cliente canceló su compra antes del pago. Esta solicitud queda cancelada; no preparar ni cobrar. El asesor puede cerrar la atención.'
// Explicit completion evidence from an actual advisor message, never client-authored.
const deliveredByAgent=text=>typeof text==='string'&&
 ['entregado','pedido entregado'].includes(text.normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[.!]+$/,'').trim().replace(/\s+/g,' '))
const reference=(tenantId,appId,storeId,key)=>'mobile:'+createHash('sha256').update([tenantId,appId,storeId,key].join(':')).digest('hex').slice(0,48)
const orderMessageIdempotency=(key,interactionId)=>{
 const bytes=createHash('sha256').update('b3-order-text:'+key+':'+interactionId).digest().subarray(0,16)
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
 const hex=bytes.toString('hex')
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
const equals=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&
 timingSafeEqual(Buffer.from(a),Buffer.from(b))
// Only legacy Peruvian nine-digit mobiles get a country prefix. A supplied
// international phone must already be E.164 and is forwarded unchanged.
function normalizeMobilePhone(phone){
 if(typeof phone!=='string')return null
 if(/^9[0-9]{8}$/.test(phone))return '+51'+phone
 return /^\+[1-9][0-9]{6,14}$/.test(phone)?phone:null
}
function normalizeCustomer(input){
 if(input===undefined)return null // Older clients may omit identity: never invent it.
 const phone=normalizeMobilePhone(input?.phone)
 if(!plainObject(input)||Object.keys(input).some(k=>!['firstName','lastName','phone','email','phoneVerified','emailVerified','address','district','reference','mode'].includes(k))||
    !['delivery','pickup'].includes(input.mode)||
    !validText(input.firstName,60)||input.firstName.trim().length<2||
    !validText(input.lastName,60)||input.lastName.trim().length<2||
    !phone||
    (input.mode==='delivery'&&(!validText(input.address,180)||input.address.trim().length<6||
      !validText(input.district,80)||input.district.trim().length<2))||
    (input.address!==undefined&&(!validText(input.address,180)||input.address.trim().length<6))||
    (input.district!==undefined&&(!validText(input.district,80)||input.district.trim().length<2))||
    (input.reference!==undefined&&(typeof input.reference!=='string'||input.reference.length>180||
      /[\x00-\x1f]/.test(input.reference)))||
    (input.email!==undefined&&(typeof input.email!=='string'||input.email.length>254||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)))||
    (input.phoneVerified!==undefined&&input.phoneVerified!==false)||
    (input.emailVerified!==undefined&&input.emailVerified!==false))
    throw fail(400,'Datos de contacto o dirección inválidos')
 return {firstName:input.firstName.trim(),lastName:input.lastName.trim(),
   phone,email:input.email?.trim().toLowerCase(),mode:input.mode,
   phoneVerified:false,emailVerified:false,
   ...(input.mode==='delivery'?{address:input.address.trim(),district:input.district.trim()}:{}),
   reference:(input.reference||'').trim()}
}
const displayPhone=phone=>phone.replace(/^\+51(9[0-9]{8})$/,'+51 $1')
function orderSummaryText(cart,store,customer){
 if(!customer)return cart.summary
 const message=[
  'POLLOS B3 - SOLICITUD DE VALIDACION',
  'Sede consultada: '+String(store.name||'Sede').trim(),
  'Cliente (datos ingresados, no verificados): '+customer.firstName+' '+customer.lastName,
  'Celular: '+displayPhone(customer.phone),
  'Modalidad: '+(customer.mode==='pickup'?'Recojo':'Delivery'),
  ...(customer.mode==='delivery'?['Direccion: '+customer.address,'Distrito: '+customer.district]:[]),
  ...(customer.reference?['Referencia: '+customer.reference]:[]),
  'PRODUCTOS: '+cart.summary.replace(/^Solicitud de validación de pedido: /,'').replace(/\. Subtotal [0-9]+\.[0-9]{2}\.$/,''),
  'Subtotal productos: S/ '+cart.subtotal.toFixed(2),
  ...(customer.mode==='delivery'?['Costo delivery: pendiente tras aceptacion (no cobrar)']:[]),
  'Estado: PENDIENTE DE VALIDACION',
  'Verificar productos y responder SOLO: aceptado o rechazado.'
 ].join('\n')
 // TU VERSO supports 8000 characters per conversation message. Never truncate silently.
 if(message.length>8000)throw fail(422,'El detalle del pedido supera el limite de texto permitido. Reduce los productos o la longitud de los datos.')
 return message
}
// The Android payload contains IDs and quantities, never a trusted FORM.
// Build the 1–5 structured fields exclusively from the published catalog and
// the normalized, unverified customer profile. Never truncate order details.
function orderForm(cart,store,customer){
 const prefix='Solicitud de validación de pedido: '
 const suffix='. Subtotal '+cart.subtotal.toFixed(2)+'.'
 if(!cart.summary.startsWith(prefix)||!cart.summary.endsWith(suffix))
  throw fail(422,'No se pudo reconstruir el detalle del catálogo')
 let remaining=cart.summary.slice(prefix.length,-suffix.length)
 const products=[]
 while(remaining.length>500&&products.length<2){
  const delimiter=remaining.lastIndexOf(', ',500)
  const split=delimiter>=100?delimiter:500
  products.push(remaining.slice(0,split).trim())
  remaining=remaining.slice(split+(split===delimiter?2:0)).trim()
 }
 products.push(remaining.trim())
 if(products.length>2||products.some(part=>!part||part.length>500))
  throw fail(422,'El pedido supera el límite de información del formulario. Reduce los productos.')
 const form={
  title:'POLLOS B3 - SOLICITUD DE VALIDACION',
  subtitle:'Subtotal productos: S/ '+cart.subtotal.toFixed(2)+'. '+(customer.mode==='pickup'?'Recojo en tienda.':'Delivery pendiente.')+' No preparar ni cobrar antes de la confirmación.',
  fields:[
   {variable:'Sede',value:String(store.name||'Sede').trim()},
   {variable:'Cliente',value:customer.firstName+' '+customer.lastName+' · '+displayPhone(customer.phone)+' (sin verificar)'+(customer.email?' · '+customer.email:'')},
   {variable:'Entrega',value:customer.mode==='pickup'?'Recojo en tienda':('Delivery · '+customer.address+' · '+customer.district+(customer.reference?' · Ref.: '+customer.reference:''))},
   ...products.map((value,index)=>({variable:products.length===1?'Productos':'Productos ('+(index+1)+'/2)',value})),
  ],
 }
 if(form.fields.some(item=>!item.value.trim()||item.value.trim().length>500))
  throw fail(422,'La información de la solicitud supera el tamaño permitido del formulario')
 return form
}
// A client-authored FORM is informational only: it never supplies authoritative prices,
// store availability, fulfillment status or an approval decision.
function validClientForm(value){
 if(!plainObject(value)||Object.keys(value).some(key=>!['title','subtitle','imageUrl','fields'].includes(key))||
    !validText(value.title,180)||
    (value.imageUrl!==undefined&&!validReceiptImageUrl(value.imageUrl))||
    value.subtitle!==undefined&&(typeof value.subtitle!=='string'||value.subtitle.length>350||
     /[\x00-\x1f\x7f]/.test(value.subtitle))||
    !Array.isArray(value.fields)||value.fields.length<1||value.fields.length>10)return false
 const names=new Set()
 for(const row of value.fields){
  if(!plainObject(row)||Object.keys(row).some(k=>!['variable','value'].includes(k))||
     !validText(row.variable,80)||!validText(row.value,500)||
     /[\x7f]/.test(row.variable)||/[\x7f]/.test(row.value))return false
  const label=row.variable.trim().toLowerCase()
  if(names.has(label))return false
  names.add(label)
 }
 return true
}
function throttled(req){
 const key=req.socket?.remoteAddress||'unknown',now=Date.now()
 if(counter.size>5000)counter.clear()
 const current=counter.get(key)
 const max=req.method==='GET'?60:10
 if(!current||now-current.since>=60000){counter.set(key,{since:now,count:1});return}
 if(++current.count>max)throw fail(429,'Demasiadas solicitudes; vuelve a intentarlo más tarde')
}
function publicStore(payload,storeId){
 // Published catalog binds this exact app to this store. Operational availability
 // comes from the current tenant-scoped stores row, NOT the cached flag stored
 // at the last publication. Otherwise a newly enabled store falsely returns 409.
 const store=payload?.stores?.find(store=>store.id===storeId)
 if(!store)throw fail(409,'La sede no figura en el catálogo publicado de esta aplicación')
 if(store.active===false)throw fail(409,'La sede está inactiva en el catálogo publicado')
 return store
}
function authorizedHour(store,storeOpen){
 if(!storeOpen(store))throw fail(409,'La sede no está habilitada')
}
export function createMobileTuVersoRoutes({pool,body,json,storeOpen,
 availability=checkAvailability,createInteraction=createMobileInteraction,
 readInteraction=readMobileInteraction,readMessages=readMobileInteractionMessages,
 sendMessage=sendMobileInteractionMessage,closeCommunication=closeMobileInteractionCommunication,
 enableCommunicationClose=()=>process.env.TUVERSO_MOBILE_COMM_CLOSE_ENABLED==='true',
 decrypt=decryptCredential,
 imageBody=null,imageMime=null,chatImageBody=readChatImageBody,receiptBaseUrl=()=>process.env.PUBLIC_API_BASE_URL,
 chatPublicBaseUrl=()=>process.env.PUBLIC_API_BASE_URL,
 receiptMasterKey=()=>process.env.INTEGRATION_MASTER_KEY,
 checkMode=connectionMode,interactionMode=mobileInteractionMode,rateLimit=throttled}){
 async function context(appId,storeId,requireOpen=true){
  const result=await pool.query(`SELECT p.tenant_id,p.revision,p.payload
   FROM published_catalogs p
   JOIN mobile_apps a ON a.app_id=p.app_id AND a.tenant_id=p.tenant_id
   JOIN tenants t ON t.id=p.tenant_id
   WHERE p.app_id=$1 AND a.enabled=true AND t.active=true`,[appId])
  if(result.rowCount!==1)throw fail(409,'Aplicación sin catálogo publicado')
  const catalog=result.rows[0]
  const store=publicStore(catalog.payload,storeId)
  if(requireOpen)authorizedHour(store,storeOpen)
  if(!requireOpen)return {tenantId:catalog.tenant_id,revision:catalog.revision,payload:catalog.payload,store}
  const live=await pool.query(`SELECT s.active,s.delivery_enabled,s.pickup_enabled
   FROM stores s JOIN tenants t ON t.id=s.tenant_id
   WHERE s.tenant_id=$1 AND s.id=$2 AND t.active=true`,[catalog.tenant_id,storeId])
  if(live.rowCount!==1||!live.rows[0].active||!(live.rows[0].delivery_enabled||live.rows[0].pickup_enabled)||!storeOpen({
   ...store,active:live.rows[0].active,delivery_enabled:live.rows[0].delivery_enabled,pickup_enabled:live.rows[0].pickup_enabled
  }))throw fail(409,'La sede ya no está habilitada')
  return {tenantId:catalog.tenant_id,revision:catalog.revision,payload:catalog.payload,store}
 }
 async function binding(tenantId,appId,storeId){
  const result=await pool.query(`SELECT i.id AS integration_id,i.encrypted_credential,i.expires_at,i.suspended,
    i.channel_type,b.id AS binding_id,b.external_location_id,b.purpose
    FROM integration_bindings b JOIN tenant_integrations i
    ON i.id=b.integration_id AND i.tenant_id=b.tenant_id
    WHERE b.tenant_id=$1 AND b.app_id=$2 AND b.store_id=$3
    AND b.purpose='ORDER_REQUEST' AND b.authorization_confirmed_at IS NOT NULL
    ORDER BY i.id`,[tenantId,appId,storeId])
  if(result.rowCount!==1)throw fail(409,'La sede no tiene una integración única y autorizada')
  const row=result.rows[0]
  // Local tenant/app/store binding, suspension and credential remain mandatory.
  // Historical scopes stored here are NOT effective permissions: TU VERSO
  // authorizes the operation from the bearer, entitlement and real scope.
  if(row.suspended||!row.encrypted_credential||row.expires_at&&new Date(row.expires_at)<=new Date()||
     row.channel_type&&row.channel_type!=='MOBILE_APP')
    throw fail(409,'La conexión no está activa o carece de credencial válida')
  return {...row,token:decrypt(row.encrypted_credential,tenantId,row.integration_id)}
 }
 // PRINT authentication does not require a published catalog or store hours.
 async function printContext(appId,storeId){
  const authorized=await pool.query(`SELECT a.tenant_id FROM mobile_apps a
   JOIN tenants t ON t.id=a.tenant_id
   JOIN stores s ON s.id=$2 AND s.tenant_id=a.tenant_id
   WHERE a.app_id=$1 AND a.enabled=true AND t.active=true`,[appId,storeId])
  if(authorized.rowCount!==1)throw fail(403,'Aplicación o sede no autorizada')
  return {tenantId:authorized.rows[0].tenant_id}
 }
 const printHandler=createPublicPrintHandler({
  findContext:printContext,findBinding:binding,readInteraction,sendMessage,
  expectedReference:reference,body,json})
 return async function route({req,res,url}){
  const match=url.pathname.match(/^\/api\/v1\/mobile\/stores\/([0-9a-f-]{36})\/agent-availability$/i)
  const creating=url.pathname==='/api/v1/mobile/interactions'
  const statusMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/(status|cancel|device|payment|communication-close)$/i)
  const printMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/print$/i)
  const messageMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/message$/i)
  const receiptMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/payment-receipt$/i)
  const receiptUploadMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/payment-receipt\/upload$/i)
  const chatImageMatch=url.pathname.match(/^\/api\/v1\/mobile\/interactions\/([0-9a-f-]{36})\/chat-image$/i)
  if(!match&&!creating&&!statusMatch&&!messageMatch&&!receiptMatch&&!receiptUploadMatch&&!chatImageMatch&&!printMatch)return false
  try{
   rateLimit(req)
   if(printMatch)return await printHandler({req,res,url,interactionId:printMatch[1]})
   if(match){
    if(req.method!=='GET')throw fail(405,'Método no permitido')
    const storeId=match[1],appId=url.searchParams.get('appId')
    if(!VALID_UUID.test(storeId)||!APP.test(appId||''))throw fail(400,'Sede o aplicación inválida')
    const ctx=await context(appId,storeId)
    if(checkMode()==='DISABLED')throw fail(503,'Consulta de TU VERSO no habilitada')
    const integration=await binding(ctx.tenantId,appId,storeId)
    const result=await availability(integration.token,{external_location_id:integration.external_location_id,purpose:'ORDER_REQUEST',id:integration.binding_id})
    if(result.result!=='AVAILABLE'&&result.result!=='UNAVAILABLE')throw fail(remoteAuthStatus(result),'No se pudo comprobar la disponibilidad')
    return json(res,200,{storeId,status:result.result,available:result.result==='AVAILABLE',checkedAt:result.providerCheckedAt??result.checkedAt,reservation:false})
   }
   if(statusMatch){
    const interactionId=statusMatch[1],operation=statusMatch[2]
    if(req.method!==(operation==='status'?'GET':'POST')&&!(operation==='payment'&&req.method==='GET'))throw fail(405,'Método no permitido')
    const input=(operation==='status'||operation==='payment'&&req.method==='GET')?Object.fromEntries(url.searchParams):await body(req)
    if(!plainObject(input)||Object.keys(input).some(k=>!['appId','storeId','fcmToken','reason'].includes(k))||
       (operation!=='device'&&input.fcmToken!==undefined)||
       (!['cancel','communication-close'].includes(operation)&&input.reason!==undefined)||
       (operation==='communication-close'&&!['CLIENT_CANCELLED','ORDER_DELIVERED'].includes(input.reason))||
       !APP.test(input.appId||'')||!VALID_UUID.test(input.storeId||''))throw fail(400,'Identificadores de seguimiento inválidos')
    const access=req.headers['x-order-access-key']
    if(!VALID_UUID.test(access||''))throw fail(403,'Clave de seguimiento inválida')
    const ctx=await context(input.appId,input.storeId,false)
    const owner={interactionId,tenantId:ctx.tenantId,appId:input.appId,storeId:input.storeId,accessKey:access}
    // A cancelled B3 order stays locally closed without polling upstream or
    // delivering new messages, independently of TU VERSO availability.
    const closed=await checkoutSessionState(pool,owner)
    if(['CANCELLED','EXPIRED','FINISHED'].includes(closed)&&operation!=='communication-close'){
     if(operation==='status')return json(res,200,{interactionId,storeId:input.storeId,
      status:closed,agentMessages:[],messagesAvailable:false})
     if(operation==='cancel'&&closed==='CANCELLED')return json(res,200,{interactionId,status:'CANCELLED'})
     if(operation==='payment'&&req.method==='GET')return json(res,200,{status:closed,expiresAt:null})
     throw fail(409,'La solicitud ya se cerró y no admite más operaciones')
    }
    if(interactionMode()!=='LIVE'&&!(operation==='communication-close'&&enableCommunicationClose()))throw fail(503,'Seguimiento de TU VERSO no disponible')
    const integration=await binding(ctx.tenantId,input.appId,input.storeId)
    const expected=reference(ctx.tenantId,input.appId,input.storeId,access)
    const remote=await readInteraction(integration.token,interactionId,{communicationCloseOnly:operation==='communication-close'})
    if(!remote.ok)throw fail(remote.httpStatus===404?404:remoteAuthStatus(remote),'No se pudo consultar la interacción')
    if(!equals(remote.data?.externalReference,expected)||
       remote.data?.externalLocationId!==integration.external_location_id||
       remote.data?.purpose!=='ORDER_REQUEST')throw fail(403,'Seguimiento no autorizado')
    // Closing the MOBILE_APP communication is independent of the final text
    // and does not release the advisor's capacity or typify the conversation.
    const terminateRemoteCommunication=async(reason='CLIENT_CANCELLED')=>{
     if(!enableCommunicationClose()){
      if(operation==='communication-close')throw fail(503,'Cierre de comunicación no habilitado')
      return // Preserve opt-in behavior for existing cancellation calls.
     }
     const ended=await closeCommunication(integration.token,interactionId,{
      eventId:orderMessageIdempotency('communication-close:'+access,interactionId),
      reason,communicationCloseOnly:operation==='communication-close',
     })
     if(!ended.ok||ended.data?.closed!==true||ended.data?.interactionId!==interactionId)
      throw fail(ended.httpStatus===409?409:remoteAuthStatus(ended),'TU VERSO no confirmó el cierre de la comunicación')
    }
    if(operation==='device')return json(res,200,await bindPersonalDevice(pool,owner,input.fcmToken))
    if(operation==='payment'){
     const data=req.method==='GET'?await readCheckoutPayment(pool,owner):await beginCheckoutPayment(pool,owner)
     return json(res,200,data)
    }
    // A canonical MOBILE_APP conversation may be closed before the customer
    // presses Cancel. Do not attempt to send a message into an already closed chat.
    const operationalConversationStatus=remote.data?.operationalConversationStatus
    // A conversation is open or closed only when TU VERSO explicitly says so.
    // Absence of an operational status is UNKNOWN, never inferred from assignment.
    const conversationState=['CLOSED','RESOLVED'].includes(operationalConversationStatus)?
     'CLOSED':operationalConversationStatus==='OPEN'?'OPEN':'UNKNOWN'
    if(operation==='cancel'&&conversationState==='CLOSED'){
     await closeCheckoutPayment(pool,owner)
     return json(res,200,{interactionId,status:'CANCELLED'})
    }
    const history=await readMessages(integration.token,interactionId,{communicationCloseOnly:operation==='communication-close'})
    // Interaction status and conversation history are independent requests.
    // For a read-only poll, a transient history failure must not make a
    // successfully identified interaction look lost or rejected to Android.
    const messagesAvailable=history.ok===true&&history.data?.interactionId===interactionId
    // The verified interaction reference and access key authorize cancellation.
    // A transient history outage is not a reason to block the cancellation.
    // Use the same idempotency key on retries and persist CANCELLED only after
    // TU VERSO acknowledges the notification (or its canonical closure).
    // The history is still used when available to recognize earlier notices.
    const messages=messagesAvailable?history.data.messages:[]
    const cancelled=messages.some(m=>m.direction==='INBOUND'&&(m.text===CANCEL_NOTICE||m.text===CANCEL_PURCHASE_NOTICE))
    if(operation==='communication-close'){
     if(!enableCommunicationClose())throw fail(503,'Cierre de comunicación no habilitado')
     if(closed==='EXPIRED')throw fail(409,'La solicitud expiró')
     if(input.reason==='CLIENT_CANCELLED'){
      // This is an explicit, authenticated communication close. It must not
      // depend on a preceding /cancel request or a cancellation notice in
      // conversation history. TU VERSO alone confirms the transport closure.
      // Never mutate checkout/agent state or send a second cancellation notice.
      await terminateRemoteCommunication('CLIENT_CANCELLED')
      return json(res,200,{interactionId,status:'CANCELLED',communicationStatus:'CLOSED'})
     }
     // Never trust a mobile-only "delivered" flag. The advisor must have
     // actually sent the terminal status in this authorized interaction.
     if(closed==='CANCELLED'||remote.data?.status==='EXPIRED')
      throw fail(409,'La solicitud no permite cierre por entrega')
     if(!messagesAvailable)throw fail(503,'No se pudo verificar la entrega en TU VERSO')
     if(!messages.some(m=>m.direction==='OUTBOUND'&&deliveredByAgent(m.text)))
      throw fail(409,'La entrega todavía no fue confirmada por el asesor')
     await terminateRemoteCommunication('FLOW_FINISHED')
     return json(res,200,{interactionId,communicationStatus:'CLOSED'})
    }
    if(operation==='cancel'){
     if(cancelled){await terminateRemoteCommunication();await closeCheckoutPayment(pool,owner);return json(res,200,{interactionId,status:'CANCELLED'})}
     if(remote.data.status==='EXPIRED')throw fail(409,'La interacción ya expiró')
     const sent=await sendMessage(integration.token,interactionId,{idempotencyKey:access,text:input.reason==='CANCEL'?CANCEL_PURCHASE_NOTICE:CANCEL_NOTICE})
     if(!sent.ok)throw fail(sent.httpStatus===409?409:remoteAuthStatus(sent),'No se pudo notificar la cancelación')
     await terminateRemoteCommunication()
     await closeCheckoutPayment(pool,owner)
     return json(res,200,{interactionId,status:'CANCELLED'})
    }
    if(cancelled){
     await terminateRemoteCommunication()
     await closeCheckoutPayment(pool,owner)
     return json(res,200,{interactionId,storeId:input.storeId,
      status:'CANCELLED',agentMessages:[],messagesAvailable:false})
    }
    // Relay verified conversation facts only. Android owns decision parsing, store
    // fallback and delivery-quote progression; the Administrator never decides.
    const acceptance=operation==='status'&&messagesAvailable?
      await interactionAcceptanceStatus(pool,{...owner,accessHash:createHash('sha256').update(access).digest('hex')},messages):null
     const acceptanceExpired=acceptance?.expired===true&&['PENDING','ACCEPTED'].includes(remote.data.status)
     const agentMessages=projectVerifiedAgentChatMessages(messages)
    return json(res,200,{interactionId,storeId:input.storeId,
     status:acceptanceExpired?'EXPIRED':remote.data.status,agentMessages,messagesAvailable,conversationState,
      ...(acceptance?{acceptance}:{}),
     ...(['OPEN','CLOSED','RESOLVED'].includes(operationalConversationStatus)?
      {operationalConversationStatus}:{})})
   }
   if(chatImageMatch){
    // Single binary upload + S2S send; neither FORM nor payment receipt.
    if(req.method!=='POST')throw fail(405,'Método no permitido')
    if(interactionMode()!=='LIVE')throw fail(503,'Mensajes MOBILE_APP no habilitados')
    const interactionId=chatImageMatch[1],appId=url.searchParams.get('appId'),
     storeId=url.searchParams.get('storeId'),access=req.headers['x-order-access-key'],
     idempotencyKey=req.headers['idempotency-key'],text=req.headers['x-chat-image-text']
    const started=Date.now(),correlationId=VALID_UUID.test(idempotencyKey||'')?idempotencyKey:null
    const trace=(event,extra={})=>console.info(JSON.stringify({event,interactionId,correlationId,
     durationMs:Date.now()-started,...extra}))
    try{
     trace('MOBILE_CHAT_IMAGE_RECEIVED')
     if(!APP.test(appId||'')||!VALID_UUID.test(storeId||'')||
        !VALID_UUID.test(access||'')||!VALID_UUID.test(idempotencyKey||'')||
        idempotencyKey===access||
        (text!==undefined&&(typeof text!=='string'||text.length>500||/[\x00-\x1f]/.test(text)))||
        [...url.searchParams.keys()].some(k=>!['appId','storeId'].includes(k)))
       throw fail(400,'Datos de imagen de chat inválidos')
     const publicUrl=new URL(chatPublicBaseUrl())
     if(publicUrl.origin!=='https://integrador.integra-b2g.com'||publicUrl.pathname!=='/'||
        publicUrl.search||publicUrl.hash)throw fail(503,'URL pública del Integrador no configurada')
     // Signing-key preflight must precede uploading bytes.
     try{chatImageCapabilityPath(interactionId,receiptMasterKey())}
     catch{throw fail(503,'Firma de imágenes no configurada')}
     const ctx=await context(appId,storeId,false)
     const owner={interactionId,tenantId:ctx.tenantId,appId,storeId,accessKey:access}
     const state=await checkoutSessionState(pool,owner)
     if(['CANCELLED','EXPIRED','FINISHED'].includes(state))throw fail(409,'Comunicación cerrada')
     const integration=await binding(ctx.tenantId,appId,storeId)
     const remote=await readInteraction(integration.token,interactionId)
     if(!remote.ok)throw fail(remote.httpStatus===404?404:remoteAuthStatus(remote),'Interacción no disponible')
     if(!equals(remote.data?.externalReference,reference(ctx.tenantId,appId,storeId,access))||
        remote.data?.externalLocationId!==integration.external_location_id||
        remote.data?.purpose!=='ORDER_REQUEST')throw fail(403,'Interacción no autorizada')
     if(['EXPIRED','REJECTED'].includes(remote.data.status)||
        ['CLOSED','RESOLVED'].includes(remote.data.operationalConversationStatus))
       throw fail(409,'La conversación no permite imágenes')
     if(req.headers['content-type']!=='application/octet-stream')
       throw fail(415,'Se requiere application/octet-stream')
     const bytes=await chatImageBody(req)
     const mime=chatImageMime(bytes)
     if(!mime)throw fail(415,'Imagen real JPEG, PNG o WebP requerida (máximo 5 MB)')
     trace('MOBILE_CHAT_IMAGE_VALIDATED')
     const digest=createHash('sha256').update(bytes).digest('hex')
     // Advisory lock is per tenant + conversation + idempotency key only.
     // Other chats, other messages and other customers remain independent.
     const client=await pool.connect()
     const scope=[ctx.tenantId,appId,storeId,interactionId,idempotencyKey].join(':')
     let locked=false
     try{
      await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[scope]);locked=true
      let existing=await client.query(`SELECT image_id,content_sha256,text,message_id,state
       FROM mobile_chat_images WHERE tenant_id=$1 AND app_id=$2 AND store_id=$3
        AND interaction_id=$4 AND idempotency_key=$5`,
       [ctx.tenantId,appId,storeId,interactionId,idempotencyKey])
      let item=existing.rows[0]
      if(item&&(item.content_sha256!==digest||(item.text??'')!==(text??'')))
       throw fail(409,'Idempotency-Key ya utilizado para otra imagen')
      if(!item){
       await client.query('BEGIN')
       try{
        const img=await client.query('INSERT INTO product_images(tenant_id,mime,content) VALUES($1,$2,$3) RETURNING id',
         [ctx.tenantId,mime,bytes])
        const id=img.rows[0].id
        await client.query(`INSERT INTO mobile_chat_images
         (image_id,tenant_id,app_id,store_id,interaction_id,idempotency_key,content_sha256,text)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
         [id,ctx.tenantId,appId,storeId,interactionId,idempotencyKey,digest,text??null])
        await client.query('COMMIT')
        item={image_id:id,content_sha256:digest,text:text??null,state:'PENDING'}
       }catch(error){await client.query('ROLLBACK');throw error}
      }
      trace('MOBILE_CHAT_IMAGE_STORED')
      if(item.state==='DELIVERED'&&VALID_UUID.test(item.message_id||'')){
       trace('MOBILE_CHAT_IMAGE_CONFIRMED',{httpStatus:200,replayed:true})
       return json(res,200,{interactionId,delivered:true,messageId:item.message_id,type:'IMAGE',
        imageId:item.image_id,replayed:true})
      }
      // Retry with the SAME key and persisted URL. Upstream idempotency is authoritative.
      const imageUrl=publicUrl.origin+chatImageCapabilityPath(item.image_id,receiptMasterKey())
      const message={idempotencyKey,type:'IMAGE',imageUrl,...(text?{text}:{})}
      trace('MOBILE_CHAT_IMAGE_TUVERSO_REQUEST')
      let result=await sendMessage(integration.token,interactionId,message)
      trace('MOBILE_CHAT_IMAGE_TUVERSO_RESPONSE',{httpStatus:result.httpStatus??null})
      // Only one bounded retry for transport failures/5xx; never switch keys.
      if(!result.ok&&(result.httpStatus===null||[502,503,504].includes(result.httpStatus))){
       await new Promise(resolve=>setTimeout(resolve,150))
       trace('MOBILE_CHAT_IMAGE_TUVERSO_REQUEST',{retry:1})
       result=await sendMessage(integration.token,interactionId,message)
       trace('MOBILE_CHAT_IMAGE_TUVERSO_RESPONSE',{httpStatus:result.httpStatus??null,retry:1})
      }
      if(!result.ok||!VALID_UUID.test(result.data?.messageId||''))
       throw fail(result.httpStatus===409?409:remoteAuthStatus(result),'TU VERSO no confirmó la imagen')
      await client.query(`UPDATE mobile_chat_images SET state='DELIVERED',message_id=$1,delivered_at=now()
       WHERE image_id=$2 AND tenant_id=$3`,[result.data.messageId,item.image_id,ctx.tenantId])
      trace('MOBILE_CHAT_IMAGE_CONFIRMED',{httpStatus:200})
      return json(res,200,{interactionId,delivered:true,messageId:result.data.messageId,
       imageId:item.image_id,type:'IMAGE',replayed:result.data.created===false})
     }finally{
      let unlockFailure=null
      if(locked)try{await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[scope])}
       catch(error){unlockFailure=error}
      // Never return a connection retaining an advisory lock to the shared pool.
      client.release(unlockFailure||undefined)
     }
    }catch(error){
     trace('MOBILE_CHAT_IMAGE_FAILED',{httpStatus:safeError(error)})
     throw error
    }
   }
   if(receiptUploadMatch){
    if(req.method!=='POST')throw fail(405,'Método no permitido')
    if(interactionMode()!=='LIVE')throw fail(503,'Recepción de comprobantes no habilitada')
    const interactionId=receiptUploadMatch[1],access=req.headers['x-order-access-key']
    if(!VALID_UUID.test(access||''))throw fail(403,'Clave del pedido inválida')
    const appId=url.searchParams.get('appId'),storeId=url.searchParams.get('storeId')
    if(!APP.test(appId||'')||!VALID_UUID.test(storeId||''))throw fail(400,'Aplicación o sede inválida')
    const base=receiptBaseUrl()
    let publicBase
    try{
     const parsed=new URL(base)
     if(!validReceiptImageUrl(parsed.origin+'/check')||parsed.pathname!=='/'||
        parsed.search||parsed.hash)throw Error('BAD_BASE')
     publicBase=parsed.origin
    }catch{throw fail(503,'Configura PUBLIC_API_BASE_URL con la URL HTTPS pública del Administrador')}
    const ctx=await context(appId,storeId,false)
    const owner={interactionId,tenantId:ctx.tenantId,appId,storeId,accessKey:access}
    const state=await checkoutSessionState(pool,owner)
    if(['CANCELLED','EXPIRED','FINISHED'].includes(state))throw fail(409,'Pedido cerrado')
    const integration=await binding(ctx.tenantId,appId,storeId)
    const remote=await readInteraction(integration.token,interactionId)
    if(!remote.ok)throw fail(remote.httpStatus===404?404:remoteAuthStatus(remote),'No se pudo verificar la interacción')
    const expected=reference(ctx.tenantId,appId,storeId,access)
    if(!equals(remote.data?.externalReference,expected)||
       remote.data?.externalLocationId!==integration.external_location_id||
       remote.data?.purpose!=='ORDER_REQUEST')throw fail(403,'Comprobante no autorizado')
    if(!receiptCommunicationAllowed(remote.data))throw fail(409,'La interacción no permite recibir comprobantes')
    if(typeof imageBody!=='function'||typeof imageMime!=='function')throw fail(503,'Carga de comprobantes no disponible')
    // Fail before persisting a receipt if the production signing key is absent.
    try{receiptSignature(interactionId,receiptMasterKey())}
    catch{throw fail(503,'Firma privada de comprobantes no configurada')}
    const bytes=await imageBody(req)
    const mime=imageMime(bytes)
    if(!mime)throw fail(415,'Solo imágenes JPEG, PNG y WebP reales')
    const client=await pool.connect()
    try{
     await client.query('BEGIN')
     const inserted=await client.query('INSERT INTO product_images(tenant_id,mime,content) VALUES($1,$2,$3) RETURNING id',[ctx.tenantId,mime,bytes])
     const imageId=inserted.rows[0].id
     await client.query('INSERT INTO mobile_payment_receipt_images(image_id,tenant_id,app_id,store_id,interaction_id) VALUES($1,$2,$3,$4,$5)',
      [imageId,ctx.tenantId,appId,storeId,interactionId])
     await client.query('COMMIT')
     return json(res,201,{imageUrl:publicBase+receiptCapabilityPath(imageId,receiptMasterKey()),imageId,mime})
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
   }
   if(messageMatch||receiptMatch){
    if(req.method!=='POST')throw fail(405,'Método no permitido')
    if(interactionMode()!=='LIVE')throw fail(503,'Mensajes de TU VERSO no habilitados')
    const interactionId=(receiptMatch||messageMatch)[1],access=req.headers['x-order-access-key']
    if(!VALID_UUID.test(access||''))throw fail(403,'Clave de seguimiento inválida')
    const input=await body(req)
    // Dedicated receipt route requires a FORM with an image, never text or a payment decision.
    const requestedType=receiptMatch?'FORM':input?.type
    // Pre-existing Android clients sent an order body without type. They remain
    // TEXT for backward compatibility; new clients must select TEXT or FORM.
    const type=requestedType===undefined?'TEXT':requestedType
    const freeText=type==='TEXT'&&input?.text!==undefined
    const directForm=type==='FORM'&&input?.form!==undefined
    const orderKeys=['appId','storeId','type','quoteRevision','catalogRevision','customerExternalId','items','customer']
    const textKeys=['appId','storeId','type','text']
    const formKeys=['appId','storeId','type','form']
    const rawMessageKey=req.headers['idempotency-key']
    const independentMessage=freeText||directForm
    const independentKeyValid=VALID_UUID.test(rawMessageKey||'')&&rawMessageKey!==access&&
     rawMessageKey!==orderMessageIdempotency(access,interactionId)
    if(!plainObject(input)||!['TEXT','FORM'].includes(type)||
       !APP.test(input.appId)||!VALID_UUID.test(input.storeId)||
       Object.keys(input).some(k=>!(directForm?formKeys:freeText?textKeys:orderKeys).includes(k))||
       (directForm?(
         (receiptMatch?input.type!==undefined:requestedType!=='FORM')||!independentKeyValid||
         !validClientForm(input.form)||(receiptMatch&&!validReceiptImageUrl(input.form.imageUrl))
       ):freeText?(
         requestedType!=='TEXT'||typeof input.text!=='string'||!input.text.trim()||
         input.text.length>8000||/[\x00-\x09\x0b-\x1f]/.test(input.text)||
         !independentKeyValid
       ):(
         input.quoteRevision!==undefined&&input.catalogRevision!==undefined||
         !Number.isSafeInteger(input.catalogRevision??input.quoteRevision)||
         (input.catalogRevision??input.quoteRevision)<1||
         !validText(input.customerExternalId,180)
       )))
      throw fail(400,'Mensaje MOBILE_APP inválido para el tipo solicitado')
    // The structured order remains server-derived. A separately supplied
    // FORM is displayed literally but can never authorize an order or price.
    const ctx=await context(input.appId,input.storeId,false)
    const session=await checkoutSessionState(pool,{interactionId,tenantId:ctx.tenantId,
     appId:input.appId,storeId:input.storeId,accessKey:access})
    if(['CANCELLED','EXPIRED','FINISHED'].includes(session))
     throw fail(409,'La solicitud ya está cerrada; no se enviarán más mensajes')
    if(receiptMatch){
     // Only an image uploaded for this specific interaction can be relayed.
     let expectedOrigin
     try{
      const base=new URL(receiptBaseUrl())
      if(!validReceiptImageUrl(base.origin+'/check')||base.pathname!=='/'||base.search||base.hash)throw Error('BAD_BASE')
      expectedOrigin=base.origin
     }catch{throw fail(503,'Configura PUBLIC_API_BASE_URL con la URL HTTPS pública del Administrador')}
     const imageUrl=input.form.imageUrl
     const receiptImageId=receiptIdFromCapabilityUrl(imageUrl,expectedOrigin,receiptMasterKey())
     if(!receiptImageId)throw fail(400,'El comprobante debe utilizar la URL autorizada por el Administrador')
     const stored=await pool.query(`SELECT 1 FROM mobile_payment_receipt_images
      WHERE image_id=$1 AND tenant_id=$2 AND app_id=$3 AND store_id=$4 AND interaction_id=$5`,
      [receiptImageId,ctx.tenantId,input.appId,input.storeId,interactionId])
     if(stored.rowCount!==1)throw fail(403,'Comprobante no asociado a este pedido')
    }
    let text,form,legacyText
    if(freeText){
     text=input.text
    }else if(directForm){
     form={
      title:input.form.title.trim(),
      ...(input.form.subtitle!==undefined?{subtitle:input.form.subtitle.trim()}:{}),
      ...(input.form.imageUrl?{imageUrl:input.form.imageUrl}:{}),
      fields:input.form.fields.map(row=>({variable:row.variable.trim(),value:row.value.trim()})),
     }
    }else{
     if(ctx.revision!==(input.catalogRevision??input.quoteRevision))
       throw fail(409,'El catálogo cambió: no se puede enviar un detalle de otra revisión')
     const cart=calculateOrderCart(ctx.payload.products,input.items)
     const customer=normalizeCustomer(input.customer)
     if(!customer)throw fail(400,'Faltan datos del cliente para enviar el pedido')
     legacyText=orderSummaryText(cart,ctx.store,customer)
     if(type==='FORM')form=orderForm(cart,ctx.store,customer)
     else text=legacyText
    }
    const integration=await binding(ctx.tenantId,input.appId,input.storeId)
    const remote=await readInteraction(integration.token,interactionId)
    if(!remote.ok)throw fail(remote.httpStatus===404?404:remoteAuthStatus(remote),'No se pudo verificar la interacción')
    const expected=reference(ctx.tenantId,input.appId,input.storeId,access)
    if(!equals(remote.data?.externalReference,expected)||
       remote.data?.externalLocationId!==integration.external_location_id||
       remote.data?.purpose!=='ORDER_REQUEST')
      throw fail(403,'Interacción no autorizada para esta aplicación y sede')
    if(remote.data.status==='EXPIRED'||remote.data.status==='REJECTED'||
       (receiptMatch&&!receiptCommunicationAllowed(remote.data)))
      throw fail(409,'La solicitud ya no permite enviar mensajes')
    const delivered=await sendMessage(integration.token,interactionId,
     type==='FORM'?{
      idempotencyKey:directForm?rawMessageKey:orderMessageIdempotency(access,interactionId),type:'FORM',form
     }:{
      idempotencyKey:independentMessage?rawMessageKey:orderMessageIdempotency(access,interactionId),
      type:'TEXT',text
     })
    // An already-delivered order TEXT from before the FORM cutover may hold
    // the same deterministic idempotency key. Never insert a duplicate FORM.
    // Never reinterpret an explicit TEXT request as an existing FORM.
    if(type==='FORM'&&!directForm&&!delivered.ok&&delivered.httpStatus===409){
     const history=await readMessages(integration.token,interactionId)
     const prior=history.ok&&history.data?.interactionId===interactionId&&
      history.data.messages.find(item=>item.direction==='INBOUND'&&
       item.text===legacyText&&VALID_UUID.test(item.id))
     if(prior)return json(res,200,{interactionId,delivered:true,messageId:prior.id,type:'TEXT'})
    }
    if(!delivered.ok||!VALID_UUID.test(delivered.data?.messageId||''))
      throw fail(delivered.httpStatus===409?409:remoteAuthStatus(delivered),'TU VERSO no confirmó el mensaje '+type)
    return json(res,200,{interactionId,delivered:true,messageId:delivered.data.messageId,type,
     ...(receiptMatch?{paymentStatus:'PENDING_VALIDATION'}:{})})
   }
   if(req.method!=='POST')throw fail(405,'Método no permitido')
   if(interactionMode()!=='LIVE'||checkMode()==='DISABLED')throw fail(503,'Interacciones TU VERSO no habilitadas')
   const input=await body(req)
   if(!plainObject(input)||Object.keys(input).some(key=>!['appId','storeId','quoteRevision','catalogRevision','customerExternalId','items','customer'].includes(key))||
      !APP.test(input.appId)||!VALID_UUID.test(input.storeId)||
      (input.quoteRevision!==undefined&&input.catalogRevision!==undefined)||
      !Number.isSafeInteger(input.catalogRevision??input.quoteRevision)||(input.catalogRevision??input.quoteRevision)<1||
      !validText(input.customerExternalId,180))throw fail(400,'Solicitud de interacción inválida')
   const idempotencyKey=req.headers['idempotency-key']
   if(!VALID_UUID.test(idempotencyKey||''))throw fail(400,'Idempotency-Key UUID obligatorio')
   const ctx=await context(input.appId,input.storeId)
   if(ctx.revision!==(input.catalogRevision??input.quoteRevision))throw fail(409,'El catálogo cambió: actualiza tu pedido')
   const cart=calculateOrderCart(ctx.payload.products,input.items)
   const customer=normalizeCustomer(input.customer)
   // Preserve the prior refusal of oversized anonymous legacy orders.
   if(cart.summary.length>1200&&!customer)
    throw fail(422,'El resumen del pedido supera el limite permitido')
   // The CREATE summary is the one-line opening TEXT visible to the agent.
   // Product, subtotal and address details are delivered separately as FORM.
   // Keep this literal identical for every new MOBILE_APP order.
   const listSummary='Pedido nuevo !! Aplicación móvil'
   const integration=await binding(ctx.tenantId,input.appId,input.storeId)
   // Do not precheck availability again here: a prior create may have succeeded
   // upstream before its HTTP acknowledgement was lost, and the assigned agent
   // may now occupy the last available slot. Android has already checked capacity.
   // TU VERSO remains authoritative for actual create admission and idempotency.
   // Replays must reach the same upstream idempotency key.
   // Stable upstream reference for retries. The public caller cannot set location, queue, price or summary.
   const externalReference=reference(ctx.tenantId,input.appId,input.storeId,idempotencyKey)
   const result=await createInteraction(integration.token,{external_location_id:integration.external_location_id,purpose:'ORDER_REQUEST'},{
    customerExternalId:input.customerExternalId,externalReference,summary:listSummary,idempotencyKey,
     ...(customer?{customer:{firstName:customer.firstName,lastName:customer.lastName,
      phone:customer.phone,...(customer.email?{email:customer.email}:{}),
      phoneVerified:false,emailVerified:false}}:{})
   })
   if(!result.ok)throw fail(result.httpStatus===409?409:result.httpStatus===429?429:remoteAuthStatus(result),'TU VERSO no pudo iniciar la solicitud')
   if(result.data?.externalReference!==externalReference||result.data?.externalLocationId!==integration.external_location_id||
      result.data?.purpose!=='ORDER_REQUEST')throw fail(503,'Respuesta de TU VERSO no corresponde a la sede autorizada')
   await recordInteractionAcceptance(pool,{interactionId:result.data.interactionId,tenantId:ctx.tenantId,
     appId:input.appId,storeId:input.storeId,accessHash:createHash('sha256').update(idempotencyKey).digest('hex')})
    return json(res,result.httpStatus===201?201:200,{interactionId:result.data.interactionId,status:result.data.status,storeId:input.storeId,externalReference:result.data.externalReference})
  }catch(error){
   const status=safeError(error)
   return json(res,status,{error:status===503?'Operación temporalmente no disponible':error.message})
  }
 }
}
