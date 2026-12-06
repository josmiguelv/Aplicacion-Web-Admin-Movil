// Public PRINT bridge. Only transport authorization, payload contract and idempotent relay.
// Never look up orders, payments, products, commercial status or compose PRINT fields.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const APP=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/
const fail=(code,message)=>Object.assign(new Error(message),{code})
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const validText=(value,max)=>typeof value==='string'&&value.trim().length>0&&
 value.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(value)
export function printFeatureEnabled(env=process.env){
 return env.INTEGRADOR_PRINT_ENABLED==='true'&&env.INTEGRADOR_PRINT_TUVERSO_CERTIFIED==='true'
}
export function validatePrintRequest({method,input,headers,interactionId,appId,storeId}){
 if(method!=='POST')throw fail(405,'Método no permitido')
 if(!UUID.test(interactionId||'')||!APP.test(appId||'')||!UUID.test(storeId||''))
  throw fail(400,'Identificadores PRINT inválidos')
 if(!object(input)||Object.keys(input).some(k=>!['type','form'].includes(k))||
    input.type!=='FORM'||!object(input.form)||
    Object.keys(input.form).some(k=>!['action','title','subtitle','fields'].includes(k))||
    input.form.action!=='PRINT'||!validText(input.form.title,180)||
    (input.form.subtitle!==undefined&&(typeof input.form.subtitle!=='string'||
      input.form.subtitle.length>350||/[\x00-\x1f\x7f]/.test(input.form.subtitle)))||
    !Array.isArray(input.form.fields)||input.form.fields.length<1||input.form.fields.length>10)
  throw fail(400,'Contrato FORM PRINT inválido')
 const seen=new Set()
 const fields=[]
 for(const item of input.form.fields){
  if(!object(item)||Object.keys(item).some(k=>!['variable','value'].includes(k))||
     !validText(item.variable,80)||!validText(item.value,500))
   throw fail(422,'Variable PRINT inválida')
  const key=item.variable.trim().toLocaleLowerCase('es')
  if(seen.has(key))throw fail(422,'Nombres de variables PRINT duplicados')
  seen.add(key)
  fields.push({variable:item.variable.trim(),value:item.value.trim()})
 }
 const access=headers?.['x-order-access-key'],idem=headers?.['idempotency-key']
 if(!UUID.test(access||''))throw fail(403,'Clave de interacción inválida')
 if(!UUID.test(idem||''))throw fail(400,'Idempotency-Key UUID obligatorio')
 return {access,idempotencyKey:idem,form:{
  action:'PRINT',title:input.form.title.trim(),
  ...(input.form.subtitle!==undefined?{subtitle:input.form.subtitle.trim()}:{}),
  fields}}
}
export function createPublicPrintHandler({findContext,findBinding,readInteraction,sendMessage,
 expectedReference,body,json,featureEnabled=printFeatureEnabled}){
 return async function handle({req,res,url,interactionId}){
  if(!featureEnabled())throw fail(503,'Servicio PRINT pendiente de habilitación')
  if(req.method!=='POST')throw fail(405,'Método no permitido')
  const appId=url.searchParams.get('appId'),storeId=url.searchParams.get('storeId')
  if([...url.searchParams.keys()].some(k=>!['appId','storeId'].includes(k))||
     url.searchParams.getAll('appId').length!==1||
     url.searchParams.getAll('storeId').length!==1)
   throw fail(400,'Parámetros PRINT inválidos')
  const input=await body(req)
  const {access,idempotencyKey,form}=validatePrintRequest({
   method:req.method,input,headers:req.headers,interactionId,appId,storeId})
  // This lookup validates ownership and the registered integration, NOT business data.
  const ctx=await findContext(appId,storeId)
  const integration=await findBinding(ctx.tenantId,appId,storeId)
  const remote=await readInteraction(integration.token,interactionId)
  if(!remote.ok)throw fail(remote.httpStatus===404?404:503,'No se pudo autenticar la interacción')
  if(remote.data?.externalReference!==expectedReference(ctx.tenantId,appId,storeId,access)||
     remote.data?.externalLocationId!==integration.external_location_id||
     remote.data?.purpose!==integration.purpose)
   throw fail(403,'Interacción ajena a la aplicación o sede autorizada')
  // Idempotency-Key belongs to the caller, forwarded unchanged to TU VERSO.
  // There is no order or document ledger in this bridge.
  const sent=await sendMessage(integration.token,interactionId,{
   type:'FORM',form,idempotencyKey})
  if(!sent.ok){
   if([401,403].includes(sent.httpStatus))throw fail(403,'TU VERSO rechazó la autorización PRINT')
   if(sent.httpStatus===409)throw fail(409,'Conflicto de idempotencia o conversación en TU VERSO')
   if(sent.httpStatus===429)throw fail(429,'Límite de solicitudes de TU VERSO')
   throw fail(503,'TU VERSO no confirmó la entrega PRINT')
  }
  if(!UUID.test(sent.data?.messageId||''))throw fail(503,'TU VERSO devolvió una respuesta PRINT inválida')
  return json(res,sent.httpStatus===201?201:200,{
   interactionId,messageId:sent.data.messageId,delivered:true,type:'FORM',action:'PRINT',
   replayed:sent.data.created===false})
 }
}
