import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {printFeatureEnabled,validatePrintRequest,printOrderFromPersisted,
 capturePrintSnapshot,createPublicPrintHandler} from './mobile-print-api.mjs'
import {ownerHash} from './mobile-reservation-domain.mjs'
const tenant=randomUUID(),store=randomUUID(),interaction=randomUUID(),orderId=randomUUID(),access=randomUUID()
const order={id:orderId,tenant_id:tenant,app_id:'com.integrab2g.pollosb3',store_id:store,
 interaction_id:interaction,idempotency_key:randomUUID(),access_hash:ownerHash(access),
 status:'CONFIRMED',confirmed_at:new Date().toISOString(),payment_status:'VERIFIED',
 customer:{firstName:'Sandra',lastName:'García',phone:'999999999'},
 mode:'delivery',service_date:'2026-12-06',service_time:'14:30',
 destination:{address:'Av. Los Nogales 482',district:'Santa Anita',reference:'Puerta negra'},
 print_snapshot:{version:1,items:[{productId:randomUUID(),name:'Pollo con papas',quantity:3}]},
 store_name:'Nogales'}
const url='https://qa.example/api/v1/mobile/interactions/'+interaction+'/print?appId=com.integrab2g.pollosb3&storeId='+store
const request={documentType:'KITCHEN_ORDER',orderId}
const headers={'x-order-access-key':access,'idempotency-key':randomUUID()}
test('QA PRINT remains OFF without both explicit security gates',()=>{
 assert.equal(printFeatureEnabled({}),false)
 assert.equal(printFeatureEnabled({B3_PRINT_ENABLED:'true'}),false)
 assert.equal(printFeatureEnabled({B3_PRINT_TUVERSO_CERTIFIED:'true'}),false)
 assert.equal(printFeatureEnabled({B3_PRINT_ENABLED:'true',B3_PRINT_TUVERSO_CERTIFIED:'true'}),true)
})
test('public contract accepts only reference body and valid tenant scoped identifiers',()=>{
 assert.deepEqual(validatePrintRequest({method:'POST',input:{...request,appId:order.app_id,storeId:store},
  headers,interactionId:interaction}),{access,idem:headers['idempotency-key']})
 assert.throws(()=>validatePrintRequest({method:'POST',input:{...request,appId:order.app_id,
  storeId:store,form:{action:'PRINT'}},headers,interactionId:interaction}),{code:400})
 assert.throws(()=>validatePrintRequest({method:'GET',input:{...request,appId:order.app_id,
  storeId:store},headers,interactionId:interaction}),{code:405})
})
test('trusted checkout snapshot stores catalog product names and quantities, never client prices',()=>{
 const id=randomUUID(),snapshot=capturePrintSnapshot({items:[{productId:id,quantity:3}]},
  [{id,name:'Combo Nogales',pricePen:9999}])
 assert.deepEqual(snapshot,{version:1,items:[{productId:id,quantity:3,name:'Combo Nogales'}]})
 assert.equal(JSON.stringify(snapshot).includes('9999'),false)
 assert.throws(()=>capturePrintSnapshot({items:[{productId:randomUUID(),quantity:3}]},
  [{id,name:'Combo Nogales'}]),{code:422})
})
test('persisted confirmed kitchen order works for cash and scheduled delivery; rejects incomplete legacy',()=>{
 const mapped=printOrderFromPersisted(order,'Nogales')
 assert.equal(mapped.items[0].quantity,3);assert.equal(mapped.scheduledAt,'2026-12-06 14:30')
 assert.equal(printOrderFromPersisted({...order,payment_status:'DUE_AT_RECEIPT'},'Nogales').paymentStatus,'DUE_AT_RECEIPT')
 for(const altered of [{...order,status:'REJECTED'},{...order,print_snapshot:null},
  {...order,payment_status:'AWAITING_VERIFICATION'},{...order,confirmed_at:null}])
  assert.throws(()=>printOrderFromPersisted(altered,'Nogales'))
})
function simulate({blocked=false,upstreamFailure=false}={}){
 let sends=0;const deliveries=new Map();const calls=[]
 const pool={async query(sql,args=[]){
  calls.push({sql,args})
  if(sql.includes('FROM mobile_scheduled_orders o')){
   if(blocked||args[0]!==orderId||args[1]!==interaction||args[2]!==tenant||
    args[3]!==order.app_id||args[4]!==store||args[5]!==order.access_hash)
    return {rowCount:0,rows:[]}
   return {rowCount:1,rows:[order]}
  }
  if(sql.includes('INSERT INTO mobile_print_deliveries')){
   if(deliveries.has('x'))return {rowCount:0,rows:[]}
   deliveries.set('x',{state:'SENDING',message_id:null})
   return {rowCount:1,rows:[{state:'SENDING',message_id:null}]}
  }
  if(sql.includes('SELECT state,message_id FROM mobile_print_deliveries')){
   return {rowCount:1,rows:[deliveries.get('x')]}
  }
  if(sql.includes('UPDATE mobile_print_deliveries SET state=\'DELIVERED\'')){
   deliveries.set('x',{state:'DELIVERED',message_id:args[4]})
   return {rowCount:1,rows:[]}
  }
  if(sql.includes('UPDATE mobile_print_deliveries SET state=\'RETRYABLE\'')){
   deliveries.set('x',{state:'RETRYABLE',message_id:null})
   return {rowCount:1,rows:[]}
  }
  throw Error('Unexpected SQL: '+sql.slice(0,80))
 }}
 const handle=createPublicPrintHandler({pool,
  findContext:async(appId,storeId)=>({tenantId:tenant,appId,storeId}),
  findBinding:async()=>({token:'dummy',external_location_id:'NOGALES'}),
  readInteraction:async()=>({ok:true,data:{externalReference:'mobile:'+awaitableReference(),
   externalLocationId:'NOGALES',purpose:'ORDER_REQUEST',status:'ACCEPTED'}}),
  sendMessage:async(_token,_id,body)=>{
   sends++;assert.equal(body.form.action,'PRINT')
   return upstreamFailure?{ok:false}:{ok:true,data:{messageId:randomUUID()}}
  },
  body:async()=>request,json:(res,status,data)=>{res.status=status;res.data=data},
  featureEnabled:()=>true
 })
 function awaitableReference(){
  const {createHash}=require('node:crypto')
  return createHash('sha256').update([tenant,order.app_id,store,order.idempotency_key].join(':')).digest('hex').slice(0,48)
 }
 async function invoke({overrideAccess=access,overrideUrl=url}={}){
  const res={}
  await handle({req:{method:'POST',headers:{...headers,'x-order-access-key':overrideAccess}},
   res,url:new URL(overrideUrl),interactionId:interaction})
  return res
 }
 return {invoke,calls,deliveries,get sends(){return sends}}
}
test('public request: duplicate print is replayed once and never recreates message',async()=>{
 const m=simulate()
 const first=await m.invoke(),again=await m.invoke()
 assert.equal(first.status,200);assert.equal(first.data.delivered,true)
 assert.equal(again.status,200);assert.equal(again.data.replayed,true)
 assert.equal(m.sends,1)
})
test('public request: wrong access never queries TU VERSO or sends PRINT',async()=>{
 const m=simulate({blocked:true})
 await assert.rejects(()=>m.invoke(),{code:404})
 assert.equal(m.sends,0)
})
