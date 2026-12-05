// QA candidate. Public request is reference-only; no client-authored PRINT fields.
// A real send requires both PRINT flags explicitly enabled after TU VERSO certification.
import {randomUUID,createHash} from 'node:crypto'
import {ownerHash,externalRef} from './mobile-reservation-domain.mjs'
import {createKitchenPrintMessage} from './kitchen-print-form.mjs'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const APP=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/
const fail=(code,message)=>Object.assign(new Error(message),{code})
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
export function printFeatureEnabled(env=process.env){
 return env.B3_PRINT_ENABLED==='true'&&env.B3_PRINT_TUVERSO_CERTIFIED==='true'
}
export function validatePrintRequest({method,input,headers,interactionId}){
 if(method!=='POST')throw fail(405,'Método no permitido')
 if(!UUID.test(interactionId||''))throw fail(400,'Interacción inválida')
 if(!input||typeof input!=='object'||Array.isArray(input)||
   Object.keys(input).some(k=>!['appId','storeId','documentType','orderId'].includes(k))||
   !APP.test(input.appId||'')||!UUID.test(input.storeId||'')||
   !UUID.test(input.orderId||'')||input.documentType!=='KITCHEN_ORDER')
  throw fail(400,'Solicitud PRINT inválida')
 const access=headers['x-order-access-key'],idem=headers['idempotency-key']
 if(!UUID.test(access||''))throw fail(403,'Acceso de pedido inválido')
 if(!UUID.test(idem||''))throw fail(400,'Idempotency-Key UUID requerido')
 return {access,idem}
}
export function printOrderFromPersisted(row,storeName){
 if(!row||!row.print_snapshot||row.status!=='CONFIRMED'||!row.confirmed_at||
   !['VERIFIED','DUE_AT_RECEIPT'].includes(row.payment_status))
  throw fail(409,'Pedido no confirmado o sin datos históricos imprimibles')
 const snapshot=row.print_snapshot
 if(snapshot.version!==1||!Array.isArray(snapshot.items)||!snapshot.items.length)
  throw fail(422,'Snapshot de cocina incompleto')
 const customer=row.customer||{}
 return {
  tenantId:row.tenant_id,interactionId:row.interaction_id,orderId:row.id,
  orderNumber:row.id.slice(0,8).toUpperCase(),storeName,
  status:row.status,confirmedAt:row.confirmed_at,paymentStatus:row.payment_status,
  mode:row.mode,scheduledAt:row.service_date+' '+row.service_time,
  customerName:[customer.firstName,customer.lastName].filter(Boolean).join(' '),
  phone:customer.phone||'',
  items:snapshot.items.map(x=>({quantity:x.quantity,name:x.name,notes:x.notes||''})),
  observations:snapshot.observations||'',
  address:row.destination?.address||'',district:row.destination?.district||'',
  reference:row.destination?.reference||''
 }
}
export function capturePrintSnapshot(cart,catalog,observations=''){
 if(!cart||!Array.isArray(cart.items)||!Array.isArray(catalog))throw fail(422,'Carrito inválido')
 const catalogMap=new Map(catalog.map(p=>[p.id,p]))
 const items=cart.items.map(item=>{
  const match=catalogMap.get(item.productId)
  if(!match||typeof match.name!=='string'||!match.name.trim()||
   match.name.trim().length>180)throw fail(422,'Producto sin nombre verificable')
  if(!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>99)throw fail(422,'Cantidad no válida')
  return {productId:item.productId,name:match.name.trim(),quantity:item.quantity}
 })
 if(items.length<1||items.length>50)throw fail(422,'Cantidad de productos inválida')
 if(typeof observations!=='string'||observations.length>500)throw fail(422,'Observaciones inválidas')
 return {version:1,items,...(observations.trim()?{observations:observations.trim()}:{})}
}
export function createPublicPrintHandler({pool,findContext,findBinding,readInteraction,sendMessage,
 body,json,featureEnabled=printFeatureEnabled}){
 return async function handle({req,res,url,interactionId}){
  if(!featureEnabled())throw fail(503,'PRINT no habilitado en este entorno')
  if(req.method!=='POST')throw fail(405,'Método no permitido')
  const submitted=await body(req)
  if(!submitted||typeof submitted!=='object'||Array.isArray(submitted)||
     Object.keys(submitted).some(k=>!['documentType','orderId'].includes(k)))
   throw fail(400,'Solo documentType y orderId están permitidos en el cuerpo')
  const input={...submitted,appId:url.searchParams.get('appId'),storeId:url.searchParams.get('storeId')}
  const {access}=validatePrintRequest({method:req.method,input,headers:req.headers,interactionId})
  const ctx=await findContext(input.appId,input.storeId)
  const result=await pool.query(`SELECT o.*,s.name AS store_name FROM mobile_scheduled_orders o
   JOIN stores s ON s.id=o.store_id AND s.tenant_id=o.tenant_id
   WHERE o.id=$1 AND o.interaction_id=$2 AND o.tenant_id=$3 AND o.app_id=$4
   AND o.store_id=$5 AND o.access_hash=$6`,
   [input.orderId,interactionId,ctx.tenantId,input.appId,input.storeId,ownerHash(access)])
  if(result.rowCount!==1)throw fail(404,'Pedido autorizado no encontrado')
  const order=printOrderFromPersisted(result.rows[0],result.rows[0].store_name)
  const payload=createKitchenPrintMessage(order)
  // TU VERSO source and authorization are checked before any outbound claim.
  const integration=await findBinding(ctx.tenantId,input.appId,input.storeId)
  const remote=await readInteraction(integration.token,interactionId)
  if(!remote.ok)throw fail(503,'No se pudo verificar la interacción')
  if(remote.data?.externalReference!==externalRef(ctx.tenantId,input.appId,input.storeId,result.rows[0].idempotency_key)||
     remote.data?.externalLocationId!==integration.external_location_id||
     remote.data?.purpose!=='ORDER_REQUEST'||
     ['CLOSED','RESOLVED'].includes(remote.data?.operationalConversationStatus)||
     ['REJECTED','EXPIRED'].includes(remote.data?.status))
   throw fail(403,'Interacción no autorizada o cerrada')
  // Claim unique durable document; a 2-minute lease is renewed by a later retry.
  const claim=await pool.query(`INSERT INTO mobile_print_deliveries(
    tenant_id,app_id,store_id,interaction_id,order_id,document_type,request_key,s2s_key,state,lease_until)
   VALUES($1,$2,$3,$4,$5,'KITCHEN_ORDER',$6,$7,'SENDING',now()+interval '2 minutes')
   ON CONFLICT(tenant_id,interaction_id,order_id,document_type) DO UPDATE SET
    state='SENDING',lease_until=now()+interval '2 minutes',updated_at=now()
    WHERE mobile_print_deliveries.state='RETRYABLE'
      OR (mobile_print_deliveries.state='SENDING' AND mobile_print_deliveries.lease_until<now())
   RETURNING state,message_id`,[
    ctx.tenantId,input.appId,input.storeId,interactionId,input.orderId,
    req.headers['idempotency-key'],payload.idempotencyKey])
  if(!claim.rowCount){
   const current=await pool.query(`SELECT state,message_id FROM mobile_print_deliveries
    WHERE tenant_id=$1 AND interaction_id=$2 AND order_id=$3 AND document_type='KITCHEN_ORDER'`,
    [ctx.tenantId,interactionId,input.orderId])
   if(current.rows[0]?.state==='DELIVERED')
    return json(res,200,{interactionId,orderId:input.orderId,documentType:'KITCHEN_ORDER',
     delivered:true,messageId:current.rows[0].message_id,replayed:true})
   return json(res,202,{interactionId,orderId:input.orderId,documentType:'KITCHEN_ORDER',
    delivered:false,status:'IN_PROGRESS'})
  }
  try{
   const sent=await sendMessage(integration.token,interactionId,payload)
   if(!sent.ok||!UUID.test(sent.data?.messageId||''))throw fail(503,'TU VERSO no confirmó PRINT')
   await pool.query(`UPDATE mobile_print_deliveries SET state='DELIVERED',message_id=$5,
    lease_until=NULL,updated_at=now() WHERE tenant_id=$1 AND interaction_id=$2 AND
    order_id=$3 AND s2s_key=$4`,
    [ctx.tenantId,interactionId,input.orderId,payload.idempotencyKey,sent.data.messageId])
   return json(res,200,{interactionId,orderId:input.orderId,documentType:'KITCHEN_ORDER',
    delivered:true,messageId:sent.data.messageId,replayed:false})
  }catch(error){
   // A failed S2S acknowledgement is uncertain: retry with the SAME S2S key.
   await pool.query(`UPDATE mobile_print_deliveries SET state='RETRYABLE',lease_until=NULL,
    updated_at=now() WHERE tenant_id=$1 AND interaction_id=$2 AND order_id=$3 AND s2s_key=$4
    AND state='SENDING'`,[ctx.tenantId,interactionId,input.orderId,payload.idempotencyKey]).catch(()=>{})
   throw fail(503,'Entrega PRINT pendiente de reintento')
  }
 }
}
