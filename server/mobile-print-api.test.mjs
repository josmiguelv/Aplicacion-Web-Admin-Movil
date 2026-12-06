import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {printFeatureEnabled,validatePrintRequest,createPublicPrintHandler} from './mobile-print-api.mjs'

const tenant=randomUUID(),interaction=randomUUID(),store=randomUUID(),access=randomUUID(),idempotencyKey=randomUUID()
const appId='com.integrab2g.pollosb3'
const form={action:'PRINT',title:'COMANDA DE COCINA',subtitle:'Pollos B3 · Nogales',fields:[
 {variable:'Pedido',value:'B3-091'}, {variable:'Productos',value:'2 pollos sin ensalada'},
 {variable:'Nota',value:'sin sal'}]}
const headers={'x-order-access-key':access,'idempotency-key':idempotencyKey}
const url=new URL('https://integrador.example/api/v1/mobile/interactions/'+interaction+'/print?appId='+appId+'&storeId='+store)
const req={method:'POST',headers}
const request={type:'FORM',form}
test('PRINT disabled by default and requires both certified gates',()=>{
 assert.equal(printFeatureEnabled({}),false)
 assert.equal(printFeatureEnabled({INTEGRADOR_PRINT_ENABLED:'true'}),false)
 assert.equal(printFeatureEnabled({INTEGRADOR_PRINT_TUVERSO_CERTIFIED:'true'}),false)
 assert.equal(printFeatureEnabled({INTEGRADOR_PRINT_ENABLED:'true',INTEGRADOR_PRINT_TUVERSO_CERTIFIED:'true'}),true)
})
test('PRINT accepts client variables without business identifiers; exactly 10 fields supported',()=>{
 const item=validatePrintRequest({method:'POST',input:request,headers,interactionId:interaction,appId,storeId:store})
 assert.deepEqual(item.form,form)
 assert.equal(item.idempotencyKey,idempotencyKey)
 const ten={...request,form:{...form,fields:Array.from({length:10},(_,i)=>({variable:'Dato '+i,value:String(i)}))}}
 assert.equal(validatePrintRequest({method:'POST',input:ten,headers,interactionId:interaction,appId,storeId:store}).form.fields.length,10)
})
test('PRINT rejects business-style payloads and unauthorized content',()=>{
 const base={method:'POST',headers,interactionId:interaction,appId,storeId:store}
 for(const extra of [
 {orderId:randomUUID(),documentType:'KITCHEN_ORDER'},
 {...request,orderId:randomUUID()}, {...request,price:123},
 {...request,form:{...form,fields:[...form.fields,{variable:'Pedido',value:'duplicate'}]}},
 {...request,form:{...form,fields:Array(11).fill({variable:'A',value:'1'})}},
 {...request,form:{...form,action:'PAY'}},
 {...request,form:{...form,imageUrl:'https://example.com/x.png'}},
 {...request,form:{...form,fields:[{variable:'Producto',value:''}]}},
 ]){
  assert.throws(()=>validatePrintRequest({...base,input:extra}),error=>[400,422].includes(error.code))
 }
 assert.throws(()=>validatePrintRequest({...base,headers:{...headers,'x-order-access-key':'bad'},input:request}),{code:403})
 assert.throws(()=>validatePrintRequest({...base,headers:{...headers,'idempotency-key':'bad'},input:request}),{code:400})
})
function harness({foreign=false,upstreamError=null,featureEnabled=()=>true}={}){
 let readCount=0,sendCount=0,contextCount=0;let lastMessage
 const output=[]
 const handle=createPublicPrintHandler({
  featureEnabled,body:async()=>request,
  findContext:async(a,s)=>{contextCount++;assert.equal(a,appId);assert.equal(s,store);return {tenantId:tenant}},
  findBinding:async(t,a,s)=>{assert.equal(t,tenant);return {token:'mock-token',external_location_id:'location-1',purpose:'ORDER_REQUEST'}},
  readInteraction:async()=>{readCount++;return {ok:true,data:{
   externalReference:foreign?'foreign':'expected',externalLocationId:'location-1',purpose:'ORDER_REQUEST',status:'PENDING'}}},
  expectedReference:()=> 'expected',
  sendMessage:async(_token,id,message)=>{sendCount++;lastMessage=message;assert.equal(id,interaction)
   return upstreamError?{ok:false,httpStatus:upstreamError}:
    {ok:true,httpStatus:201,data:{messageId:randomUUID(),created:true}}},
  json:(res,status,payload)=>{res.status=status;res.payload=payload;output.push(res)},
 })
 return {handle,output,get readCount(){return readCount},
 get sendCount(){return sendCount},get contextCount(){return contextCount},get lastMessage(){return lastMessage}}
}
test('PRINT public bridge forwards the exact FORM unchanged with client idempotency',async()=>{
 const h=harness(),res={}
 await h.handle({req,res,url,interactionId:interaction})
 assert.equal(res.status,201)
 assert.equal(res.payload.delivered,true)
 assert.equal(h.sendCount,1)
 assert.deepEqual(h.lastMessage,{type:'FORM',form,idempotencyKey})
})
test('PRINT bridge denies foreign interaction before any S2S send',async()=>{
 const h=harness({foreign:true})
 await assert.rejects(()=>h.handle({req,res:{},url,interactionId:interaction}),{code:403})
 assert.equal(h.sendCount,0)
})
test('PRINT bridge fails closed without touching tenant, orders or TU VERSO',async()=>{
 const h=harness({featureEnabled:()=>false})
 await assert.rejects(()=>h.handle({req,res:{},url,interactionId:interaction}),{code:503})
 assert.equal(h.contextCount,0);assert.equal(h.sendCount,0)
})
test('PRINT bridge preserves upstream 409 and 429 without business reinterpretation',async()=>{
 for(const [upstreamError,expected] of [[409,409],[429,429],[503,503]]){
  const h=harness({upstreamError})
  await assert.rejects(()=>h.handle({req,res:{},url,interactionId:interaction}),{code:expected})
  assert.equal(h.sendCount,1)
 }
})
test('PRINT query must contain one appId/storeId only; no extra params',async()=>{
 const h=harness()
 const extra=new URL(url);extra.searchParams.append('appId',appId)
 await assert.rejects(()=>h.handle({req,res:{},url:extra,interactionId:interaction}),{code:400})
 assert.equal(h.contextCount,0)
})
