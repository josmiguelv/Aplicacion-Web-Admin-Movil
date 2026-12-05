import {createHash} from 'node:crypto'

// Internal-only formatter. The caller must provide a persisted, already CONFIRMED
// commercial record; never pass Android/Web-authored FORM or free-text replies.
// No sender is enabled while TU VERSO PRINT is not deployed/certified.
const BAD=(message)=>Object.assign(new Error(message),{code:422})
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const text=(value,max,label)=>{
 if(typeof value!=='string'||!value.trim()||value.trim().length>max||
   /[\x00-\x1f\x7f]/.test(value))throw BAD(label+' supera límites o está vacío')
 return value.trim()
}
const optional=(value,max,label)=>value==null||value===''?'':text(value,max,label)
const validId=(value,label)=>{if(!UUID.test(value||''))throw BAD(label+' inválido');return value}
export function deterministicKitchenPrintKey({tenantId,interactionId,orderId}){
 for(const [label,id] of [['Empresa',tenantId],['Interacción',interactionId],['Pedido',orderId]])
  validId(id,label)
 const bytes=createHash('sha256').update(
  'integrador:print:kitchen:v1:'+tenantId+':'+interactionId+':'+orderId).digest().subarray(0,16)
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
 const h=bytes.toString('hex')
 return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')
}
// Fails CLOSED if any product, personalization or observation would be truncated.
export function kitchenPrintForm(order){
 if(!order||order.status!=='CONFIRMED'||!order.confirmedAt)
  throw BAD('No hay confirmación definitiva del pedido')
 if(!['VERIFIED','DUE_AT_RECEIPT'].includes(order.paymentStatus))
  throw BAD('No hay comprobación de modalidad de pago')
 const mode=order.mode==='delivery'?'Delivery':order.mode==='pickup'?'Recojo':null
 if(!mode)throw BAD('Modalidad inválida')
 const store=text(order.storeName,180,'Sede')
 const name=text(order.customerName,180,'Cliente')
 const phone=optional(order.phone,40,'Teléfono')
 const products=order.items
 if(!Array.isArray(products)||products.length===0)throw BAD('Sin productos confiables')
 const lines=products.map(item=>{
  if(!item||!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>999)
   throw BAD('Cantidad inválida')
  const description=text(item.name,180,'Producto')
  const notes=optional(item.notes,500,'Personalizaciones')
  return item.quantity+' x '+description+(notes?' · '+notes:'')
 })
 const observation=optional(order.observations,500,'Observaciones')
 const address=order.mode==='delivery'?
  [text(order.address,180,'Dirección'),text(order.district,80,'Distrito'),
   optional(order.reference,180,'Referencia')].filter(Boolean).join(' · '):''
 const schedule=order.scheduledAt?
  text(order.scheduledAt,80,'Fecha programada'):'Inmediato'
 const fields=[
  {variable:'Pedido',value:'#'+text(order.orderNumber,80,'Identificador de pedido')},
  {variable:'Sede',value:store},
  {variable:'Modalidad',value:mode+' · '+schedule},
  {variable:'Cliente',value:name},
  ...(address?[{variable:'Dirección',value:address}]:[]),
  ...(phone?[{variable:'Teléfono',value:phone}]:[]),
  ...(observation?[{variable:'Observaciones',value:observation}]:[]),
  {variable:'Destino',value:'COCINA'}
 ]
 // Leave room for all products, reject instead of silently losing content.
 const slots=10-fields.length
 const productGroups=[]
 for(const line of lines){
  if(line.length>500)throw BAD('Detalle de producto excede 500 caracteres')
  const last=productGroups.at(-1)
  if(last&&last.length+2+line.length<=500)productGroups[productGroups.length-1]+='; '+line
  else productGroups.push(line)
 }
 if(productGroups.length>slots)throw BAD('Productos exceden los campos disponibles')
 for(let i=0;i<productGroups.length;i++)fields.splice(4+i,0,{
  variable:productGroups.length===1?'Productos':`Productos ${i+1}`,value:productGroups[i]})
 if(fields.length>10)throw BAD('Más de 10 variables')
 for(const f of fields){text(f.variable,80,'Variable');text(f.value,500,'Valor')}
 return {action:'PRINT',title:'COMANDA - COCINA',subtitle:'Pollos B3 · '+store,fields}
}
export function createKitchenPrintMessage(order){
 const idempotencyKey=deterministicKitchenPrintKey(order)
 return {type:'FORM',idempotencyKey,form:kitchenPrintForm(order)}
}
