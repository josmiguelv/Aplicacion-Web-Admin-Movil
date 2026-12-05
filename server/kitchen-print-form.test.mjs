import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {kitchenPrintForm,createKitchenPrintMessage,deterministicKitchenPrintKey} from './kitchen-print-form.mjs'
const make=(overrides={})=>({
 tenantId:randomUUID(),interactionId:randomUUID(),orderId:randomUUID(),
 orderNumber:'10941',status:'CONFIRMED',confirmedAt:'2026-12-05T17:30:00Z',
 paymentStatus:'VERIFIED',storeName:'Nogales',customerName:'Sandra',
 phone:'999999999',mode:'delivery',address:'Av. Los Nogales 482',
 district:'Santa Anita',reference:'Puerta negra',
 items:[{quantity:3,name:'1/4 de pollo con papas',notes:'sin ensalada'}],
 observations:'2 pechos y 1 pierna',...overrides
})
test('PRINT: confirmed delivery emits no prices or payment proofs and is deterministic',()=>{
 const order=make(),a=createKitchenPrintMessage(order),b=createKitchenPrintMessage(order)
 assert.deepEqual(a,b);assert.equal(a.type,'FORM');assert.equal(a.form.action,'PRINT')
 assert.equal(a.form.fields.some(f=>/precio|subtotal|total|comprobante|yape|plin/i.test(f.variable)),false)
 assert.equal(a.form.fields.find(f=>f.variable==='Dirección').value.includes('Puerta negra'),true)
 assert.equal(a.form.fields.find(f=>f.variable==='Productos').value.includes('3 x'),true)
 assert.equal(a.form.fields.find(f=>f.variable==='Observaciones').value,'2 pechos y 1 pierna')
 assert.equal(a.idempotencyKey,deterministicKitchenPrintKey(order))
})
test('PRINT: scheduled pickup and cash on delivery are valid only after commercial confirmation',()=>{
 const pickup=kitchenPrintForm(make({mode:'pickup',scheduledAt:'2026-12-07 14:30',paymentStatus:'DUE_AT_RECEIPT'}))
 assert.equal(pickup.fields.some(f=>f.variable==='Dirección'),false)
 assert.match(pickup.fields.find(f=>f.variable==='Modalidad').value,/Recojo · 2026-12-07/)
 assert.equal(kitchenPrintForm(make({paymentStatus:'DUE_AT_RECEIPT'})).action,'PRINT')
})
test('PRINT: reject unconfirmed, rejected, expired, pending payment and invalid fields',()=>{
 for(const status of ['PENDING','REJECTED','EXPIRED','CANCELLED']){
  assert.throws(()=>kitchenPrintForm(make({status})),{code:422})
 }
 assert.throws(()=>kitchenPrintForm(make({paymentStatus:'AWAITING_VERIFICATION'})),{code:422})
 assert.throws(()=>kitchenPrintForm(make({items:[]})),{code:422})
 assert.throws(()=>kitchenPrintForm(make({items:[{quantity:1,name:'x'.repeat(501)}]})),{code:422})
 assert.throws(()=>kitchenPrintForm(make({observations:'x'.repeat(501)})),{code:422})
})
test('PRINT: 10 variables max, never truncate products or notes',()=>{
 const order=make({mode:'pickup',phone:'',observations:'',items:Array.from({length:5},(_,i)=>({
  quantity:i+1,name:'Producto '+i+' '+'.'.repeat(130),notes:'Detalle '+i+' '+'.'.repeat(300)
 }))})
 const form=kitchenPrintForm(order)
 assert.equal(form.fields.length,10)
 assert.equal(form.fields.filter(f=>f.variable.startsWith('Productos')).length,5)
 const tooMany=make({mode:'pickup',phone:'',observations:'',items:Array.from({length:6},(_,i)=>({
  quantity:1,name:'Producto '+i+' '+'.'.repeat(130),notes:'Detalle '+i+' '+'.'.repeat(300)
 }))})
 assert.throws(()=>kitchenPrintForm(tooMany),{code:422})
})
test('PRINT: two concurrent orders use independent keys',()=>{
 const shared=make();const a=createKitchenPrintMessage(shared)
 const b=createKitchenPrintMessage({...shared,orderId:randomUUID()})
 assert.notEqual(a.idempotencyKey,b.idempotencyKey)
})
