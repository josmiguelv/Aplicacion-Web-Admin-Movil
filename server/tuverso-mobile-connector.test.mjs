import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {createMobileInteraction,readMobileInteraction,pollMobileInteractionEvents,
 sendMobileInteractionMessage,readMobileInteractionMessages,closeMobileInteractionCommunication,mobileInteractionMode} from './tuverso-mobile-connector.mjs'
const token='tuverso_'+'a'.repeat(64)
const binding={external_location_id:'sede-b3-001',purpose:'ORDER_REQUEST'}
const input={customerExternalId:'cliente-externo-123',externalReference:'pedido-externo-789',
 summary:'Consulta de pedido sin datos de pago',idempotencyKey:randomUUID()}
const xid=randomUUID()
const remote={interactionId:xid,externalReference:input.externalReference,
 externalLocationId:binding.external_location_id,purpose:binding.purpose,
 status:'PENDING',estimatedMinutes:null,decisionReason:null}
const ok=(data,status=201)=>new Response(JSON.stringify({data}),{
 status,headers:{'Content-Type':'application/json'}})
const withFetch=async(fn,cb)=>{
 const original=globalThis.fetch
 globalThis.fetch=fn
 try{return await cb()}finally{globalThis.fetch=original}
}
test('feature flag disables all external request calls without touching network',async()=>{
 const old=process.env.TUVERSO_LIVE_REQUESTS_ENABLED
 delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED
 try{
  assert.equal(mobileInteractionMode(),'DISABLED')
  await withFetch(()=>{throw Error('MUST NOT CALL')},async()=>{
   const result=await createMobileInteraction(token,binding,input)
   assert.equal(result.ok,false);assert.equal(result.errorCode,'REQUESTS_DISABLED')
  })
 }finally{if(old===undefined)delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED;else process.env.TUVERSO_LIVE_REQUESTS_ENABLED=old}
})
test('S2S create sends exact authorized location, scoped bearer and stable idempotency; never returns bearer',async()=>{
 const oldFlag=process.env.TUVERSO_LIVE_REQUESTS_ENABLED,oldMode=process.env.NODE_ENV
 const oldTarget=process.env.TUVERSO_INTERACTIONS_TEST_URL
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 try{
  let called=0
  const fetcher=async(url,options)=>{
   called++
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/interactions')
   assert.equal(options.method,'POST')
   assert.equal(options.redirect,'error')
   assert.equal(options.headers.Authorization,'Bearer '+token)
   assert.equal(options.headers['Idempotency-Key'],input.idempotencyKey)
   assert.equal(options.headers.Cookie,undefined)
   assert.equal(options.headers.Origin,undefined)
   assert.deepEqual(JSON.parse(options.body),{
    externalLocationId:binding.external_location_id,purpose:'ORDER_REQUEST',
    customerExternalId:input.customerExternalId,externalReference:input.externalReference,
    summary:input.summary,
   })
   return ok(remote)
  }
  await withFetch(fetcher,async()=>{
   const result=await createMobileInteraction(token,binding,input)
   assert.equal(result.ok,true)
   assert.equal(result.httpStatus,201)
   assert.deepEqual(result.data,remote)
   assert.equal(JSON.stringify(result).includes(token),false)
  })
  assert.equal(called,1)
  await withFetch(()=>ok({malicious:true}),async()=>{
   const result=await createMobileInteraction(token,binding,input)
   assert.equal(result.errorCode,'INVALID_RESPONSE')
  })
  await withFetch(()=>new Response('Bearer '+token,{status:401}),async()=>{
   const result=await createMobileInteraction(token,binding,input)
   assert.equal(result.httpStatus,401);assert.equal(result.errorCode,'UPSTREAM_401')
   assert.equal(JSON.stringify(result).includes(token),false)
  })
  await withFetch(()=>new Response('x'.repeat(17000),{status:201}),async()=>{
   const result=await createMobileInteraction(token,binding,input)
   assert.equal(result.errorCode,'CONNECTION_FAILED')
  })
 }finally{
  if(oldFlag===undefined)delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED;else process.env.TUVERSO_LIVE_REQUESTS_ENABLED=oldFlag
  if(oldMode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldMode
  if(oldTarget===undefined)delete process.env.TUVERSO_INTERACTIONS_TEST_URL;else process.env.TUVERSO_INTERACTIONS_TEST_URL=oldTarget
 }
})
test('S2S create forwards valid structured customer to TU VERSO without adding secrets',async()=>{
 const previous={mode:process.env.NODE_ENV,enabled:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  target:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const customer={firstName:'Ana',lastName:'Quispe',phone:'+51912345678',
  email:'ana@example.com',phoneVerified:false,emailVerified:false}
 try{
  await withFetch(async(url,options)=>{
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/interactions')
   const body=JSON.parse(options.body)
   assert.deepEqual(body.customer,customer)
   assert.equal(body.customerExternalId,input.customerExternalId)
   return ok(remote)
  },async()=>{assert.equal((await createMobileInteraction(token,binding,{...input,customer})).ok,true)})
  await assert.rejects(()=>createMobileInteraction(token,binding,{...input,
   customer:{...customer,phoneVerified:true}}))
  await assert.rejects(()=>createMobileInteraction(token,binding,{...input,
   customer:{...customer,phone:'912345678'}}))
  for(const international of ['+573001234567','+593987654321','+51987654321']){
   await withFetch(async(url,options)=>{
    const body=JSON.parse(options.body)
    assert.equal(body.customer.phone,international)
    assert.equal(body.customer.phoneVerified,false)
    assert.equal(body.customer.emailVerified,false)
    assert.equal(body.customerExternalId,input.customerExternalId)
    assert.equal(options.headers['Idempotency-Key'],input.idempotencyKey)
    return ok(remote)
   },async()=>{assert.equal((await createMobileInteraction(token,binding,{...input,
    customer:{...customer,phone:international}})).ok,true)})
  }
  for(const malformed of ['++51912345678','+57300 1234567','+0001234567',
   '+123456','+1234567890123456','573001234567']){
   await assert.rejects(()=>createMobileInteraction(token,binding,{...input,
    customer:{...customer,phone:malformed}}))
  }
 }finally{
  for(const [key,name] of [['mode','NODE_ENV'],['enabled','TUVERSO_LIVE_REQUESTS_ENABLED'],
   ['target','TUVERSO_INTERACTIONS_TEST_URL']]){
   if(previous[key]===undefined)delete process.env[name]
   else process.env[name]=previous[key]
  }
 }
})
test('unapproved data, other-provider credentials and invalid ids fail before any call',async()=>{
 for(const changes of [
  {idempotencyKey:'not-a-uuid'},{summary:''},{customerExternalId:'bad\nline'},
  {externalReference:'x'.repeat(181)},{tenantId:'attacker'},
 ])await assert.rejects(()=>createMobileInteraction(token,binding,{...input,...changes}))
 await assert.rejects(()=>createMobileInteraction(token,{...binding,purpose:'INVALID PURPOSE'},input))
 await assert.rejects(()=>readMobileInteraction(token,'../etc/passwd'))
 await assert.rejects(()=>pollMobileInteractionEvents(token,{after:'invalid'}))
 await assert.rejects(()=>sendMobileInteractionMessage(token,xid,{idempotencyKey:randomUUID(),text:''}))
})
test('polling and replies are private, fixed-route and validate response shape',async()=>{
 const old=process.env.TUVERSO_LIVE_REQUESTS_ENABLED
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 try{
  await withFetch(async(url,options)=>{
   assert.equal(String(url),'https://api.tuverso.integra-b2g.com/api/v1/interactions/events?limit=25')
   assert.equal(options.method,'GET')
   return ok({events:[{id:randomUUID(),interactionId:xid,kind:'REQUEST_ACCEPTED',createdAt:new Date().toISOString()}],
    nextCursor:null,hasMore:false},200)
  },async()=>{assert.equal((await pollMobileInteractionEvents(token,{limit:25})).data.events.length,1)})
  await withFetch(async(url,opts)=>{
   assert.equal(String(url),'https://api.tuverso.integra-b2g.com/api/v1/conversations/'+xid+'/messages')
   assert.equal(opts.method,'POST');return ok({created:true,messageId:randomUUID()})
  },async()=>{assert.equal((await sendMobileInteractionMessage(token,xid,{idempotencyKey:randomUUID(),text:'Hola'})).ok,true)})
 }finally{if(old===undefined)delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED;else process.env.TUVERSO_LIVE_REQUESTS_ENABLED=old}
})

test('Pollos B3 multiline order detail preserves line breaks without allowing unsafe controls',async()=>{
 const previous={
  mode:process.env.NODE_ENV,
  enabled:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  target:process.env.TUVERSO_INTERACTIONS_TEST_URL
 };
 process.env.NODE_ENV='test';
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true';
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso';
 const detail=[
  'POLLOS B3 - SOLICITUD DE VALIDACION',
  'Sede consultada: Nogales',
  'PRODUCTOS: Un producto del catálogo',
  'Subtotal productos: S/ 13.00',
  'Verificar productos y responder SOLO: aceptado o rechazado.'
 ].join('\n');
 try{
  let calls=0;
  await withFetch(async(url,options)=>{
   calls++;
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'/messages');
   assert.equal(options.method,'POST');
   assert.equal(options.headers.Authorization,'Bearer '+token);
   assert.equal(JSON.parse(options.body).text,detail);
   assert.equal(options.headers['Idempotency-Key'].length,36);
   return ok({created:true,messageId:randomUUID()},201);
  },async()=>{
   const key=randomUUID();
   const result=await sendMobileInteractionMessage(token,xid,{idempotencyKey:key,text:detail});
   assert.equal(result.ok,true);
   assert.equal(result.httpStatus,201);
   assert.ok(result.data.messageId);
  });
  assert.equal(calls,1);
  for(const text of ['Uno\rDos','Uno\tDos','Uno\0Dos','']) {
   await assert.rejects(()=>sendMobileInteractionMessage(token,xid,{idempotencyKey:randomUUID(),text}));
  }
 }finally{
  for(const [key,name] of [['mode','NODE_ENV'],['enabled','TUVERSO_LIVE_REQUESTS_ENABLED'],
   ['target','TUVERSO_INTERACTIONS_TEST_URL']]){
   if(previous[key]===undefined)delete process.env[name];
   else process.env[name]=previous[key];
  }
 }
});

test('MOBILE_APP FORM posts exact server-side typed fields; rejects cross-content replay',async()=>{
 const env={mode:process.env.NODE_ENV,enabled:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  target:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const form={title:'SOLICITUD DE VALIDACION',subtitle:'No preparar antes de aceptar',
  fields:[{variable:'Sede',value:'Nogales'},
   {variable:'Productos',value:'2 x Pollo A'},
   {variable:'Subtotal',value:'S/ 40.00'}]}
 try{
  const idempotencyKey=randomUUID()
  await withFetch(async(url,opts)=>{
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'/messages')
   assert.equal(opts.method,'POST')
   assert.equal(opts.headers['Idempotency-Key'],idempotencyKey)
   assert.equal(opts.headers.Authorization,'Bearer '+token)
   assert.deepEqual(JSON.parse(opts.body),{type:'FORM',form})
   return ok({created:true,messageId:randomUUID()})
  },async()=>{
   const result=await sendMobileInteractionMessage(token,xid,{idempotencyKey,type:'FORM',form})
   assert.equal(result.ok,true)
  })
  await withFetch(()=>{throw Error('INVALID FORM MUST NOT REACH NETWORK')},async()=>{
   for(const invalid of [
    {type:'FORM',form,text:'Texto ambiguo'},
    {type:'FORM',form:{...form,fields:[{variable:'Sede',value:'Nogales'},{variable:'sede',value:'Otra'}]}},
    {type:'FORM',form:{...form,fields:[{variable:'Pedido',value:'x'.repeat(501)}]}},
    {type:'FORM',form:{...form,fields:Array(6).fill({variable:'Sede',value:'x'})}},
    {type:'FORM',form:{...form,fields:[],buttons:['aceptar','rechazar']}},
    {type:'TEXT',form,text:'Mensaje'},
    {type:'UNSUPPORTED',form},
    {type:'FORM',form:null},
   ])await assert.rejects(()=>sendMobileInteractionMessage(token,xid,{idempotencyKey:randomUUID(),...invalid}))
  })
 }finally{
  for(const [key,name] of [['mode','NODE_ENV'],['enabled','TUVERSO_LIVE_REQUESTS_ENABLED'],
   ['target','TUVERSO_INTERACTIONS_TEST_URL']]){
   if(env[key]===undefined)delete process.env[name];else process.env[name]=env[key]
  }
 }
})

test('WebSocket read-only override permits GET status/events with writes disabled; REST remains blocked',async()=>{
 const previous={node:process.env.NODE_ENV,requests:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  ws:process.env.B3_MOBILE_WS_ENABLED,target:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='false'
 process.env.B3_MOBILE_WS_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const calls=[]
 try{
  await withFetch(async(url,options)=>{
   calls.push({url:String(url),method:options.method})
   assert.equal(options.method,'GET')
   assert.equal(options.headers.Authorization,'Bearer '+token)
   return new Response('',{status:401})
  },async()=>{
   assert.equal((await readMobileInteraction(token,xid)).errorCode,'REQUESTS_DISABLED')
   assert.equal((await pollMobileInteractionEvents(token)).errorCode,'REQUESTS_DISABLED')
   assert.equal(calls.length,0)
   assert.equal((await readMobileInteraction(token,xid,{wsReadOnly:true})).httpStatus,401)
   assert.equal((await pollMobileInteractionEvents(token,{wsReadOnly:true})).httpStatus,401)
   assert.equal(calls.length,2)
   assert.ok(calls.every(x=>x.method==='GET'))
   assert.equal((await createMobileInteraction(token,binding,input)).errorCode,'REQUESTS_DISABLED')
   assert.equal(calls.length,2)
   process.env.B3_MOBILE_WS_ENABLED='false'
   assert.equal((await readMobileInteraction(token,xid,{wsReadOnly:true})).errorCode,'REQUESTS_DISABLED')
   assert.equal(calls.length,2)
  })
 }finally{
  for(const [key,previousValue] of [['NODE_ENV',previous.node],['TUVERSO_LIVE_REQUESTS_ENABLED',previous.requests],['B3_MOBILE_WS_ENABLED',previous.ws],['TUVERSO_INTERACTIONS_TEST_URL',previous.target]]){
   if(previousValue===undefined)delete process.env[key]
   else process.env[key]=previousValue
  }
 }
})

test('only read/verify/close are allowed with close flag while all order writes remain disabled',async()=>{
 const previous={node:process.env.NODE_ENV,requests:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  close:process.env.TUVERSO_MOBILE_COMM_CLOSE_ENABLED,target:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='false'
 process.env.TUVERSO_MOBILE_COMM_CLOSE_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const eventId=randomUUID(),seen=[]
 try{
  await withFetch(async(url,options)=>{
   seen.push({url:String(url),method:options.method})
   assert.equal(options.headers.Authorization,'Bearer '+token)
   if(options.method==='POST'){
    assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'/close')
    assert.equal(options.headers['Idempotency-Key'],eventId)
    assert.deepEqual(JSON.parse(options.body),{version:1,type:'CONVERSATION_CLOSE',
     interactionId:xid,eventId,reason:'FLOW_FINISHED'})
    return ok({interactionId:xid,conversationId:xid,closed:true,replayed:false},200)
   }
   return new Response('',{status:401})
  },async()=>{
   assert.equal((await readMobileInteraction(token,xid)).errorCode,'REQUESTS_DISABLED')
   assert.equal((await readMobileInteractionMessages(token,xid)).errorCode,'REQUESTS_DISABLED')
   assert.equal((await closeMobileInteractionCommunication(token,xid,{eventId,reason:'FLOW_FINISHED'})).errorCode,'REQUESTS_DISABLED')
   assert.equal(seen.length,0)
   assert.equal((await readMobileInteraction(token,xid,{communicationCloseOnly:true})).httpStatus,401)
   assert.equal((await readMobileInteractionMessages(token,xid,{communicationCloseOnly:true})).httpStatus,401)
   const closed=await closeMobileInteractionCommunication(token,xid,{eventId,reason:'FLOW_FINISHED',communicationCloseOnly:true})
   assert.equal(closed.ok,true)
   assert.equal(closed.data.closed,true)
   assert.deepEqual(seen.map(x=>x.method),['GET','GET','POST'])
   assert.equal((await createMobileInteraction(token,binding,input)).errorCode,'REQUESTS_DISABLED')
   assert.equal((await sendMobileInteractionMessage(token,xid,{idempotencyKey:eventId,text:'test'})).errorCode,'REQUESTS_DISABLED')
   assert.equal(seen.length,3)
   process.env.TUVERSO_MOBILE_COMM_CLOSE_ENABLED='false'
   assert.equal((await closeMobileInteractionCommunication(token,xid,{eventId,communicationCloseOnly:true})).errorCode,'REQUESTS_DISABLED')
   assert.equal(seen.length,3)
  })
 }finally{
  for(const [name,val] of [['NODE_ENV',previous.node],['TUVERSO_LIVE_REQUESTS_ENABLED',previous.requests],['TUVERSO_MOBILE_COMM_CLOSE_ENABLED',previous.close],['TUVERSO_INTERACTIONS_TEST_URL',previous.target]]){
   if(val===undefined)delete process.env[name];else process.env[name]=val
  }
 }
})

test('IMAGE S2S sends exact typed payload, bearer, same idempotency; text remains independent',async()=>{
 const before={flag:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,mode:process.env.NODE_ENV,
  testUrl:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.NODE_ENV='test'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const idempotencyKey=randomUUID()
 const imageUrl='https://integrador.integra-b2g.com/api/v1/mobile/chat-images/'+randomUUID()+'?s='+'a'.repeat(64)
 try{
  await withFetch(async(url,opts)=>{
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'/messages')
   assert.equal(opts.headers.Authorization,'Bearer '+token)
   assert.equal(opts.headers['Idempotency-Key'],idempotencyKey)
   assert.deepEqual(JSON.parse(opts.body),{type:'IMAGE',imageUrl,text:'Imagen adjunta'})
   return ok({messageId:randomUUID(),created:true})
  },async()=>{
   const result=await sendMobileInteractionMessage(token,xid,{type:'IMAGE',imageUrl,
    text:'Imagen adjunta',idempotencyKey})
   assert.equal(result.ok,true)
  })
  for(const invalid of [
   imageUrl.replace('integrador.integra-b2g.com','attacker.invalid'),
   imageUrl.replace('https://','http://'),
   imageUrl+'&other=1'
  ])await assert.rejects(()=>sendMobileInteractionMessage(token,xid,{
   idempotencyKey:randomUUID(),type:'IMAGE',imageUrl:invalid}))
 }finally{
  if(before.flag===undefined)delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED
  else process.env.TUVERSO_LIVE_REQUESTS_ENABLED=before.flag
  if(before.mode===undefined)delete process.env.NODE_ENV
  else process.env.NODE_ENV=before.mode
  if(before.testUrl===undefined)delete process.env.TUVERSO_INTERACTIONS_TEST_URL
  else process.env.TUVERSO_INTERACTIONS_TEST_URL=before.testUrl
 }
})

test('outbound IMAGE S2S conversation preserves original metadata while TEXT remains compatible',async()=>{
 const old={mode:process.env.NODE_ENV,flag:process.env.TUVERSO_LIVE_REQUESTS_ENABLED,
  target:process.env.TUVERSO_INTERACTIONS_TEST_URL}
 process.env.NODE_ENV='test'
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const messageId=randomUUID(),tenantId=randomUUID(),imageId=randomUUID()
 const imageUrl='https://api.tuverso.integra-b2g.com/api/v1/mobile-agent-images/'+tenantId+'/'+imageId+'?s='+'a'.repeat(64)
 const messages=[
  {id:messageId,direction:'OUTBOUND',type:'IMAGE',text:'📷 Imagen',imageUrl,
   createdAt:'2026-11-30T21:00:00.000Z'},
  {id:randomUUID(),direction:'OUTBOUND',text:'Hola',createdAt:'2026-11-30T21:00:01.000Z'},
  {id:randomUUID(),direction:'OUTBOUND',type:'FORM',text:'Pedido',
   createdAt:'2026-11-30T21:00:02.000Z'}
 ]
 try{
  await withFetch(async(url,options)=>{
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'?limit=100')
   assert.equal(options.headers.Authorization,'Bearer '+token)
   return ok({interactionId:xid,conversationId:xid,status:'PENDING',
    messages,hasMore:false,nextCursor:null},200)
  },async()=>{
   const result=await readMobileInteractionMessages(token,xid)
   assert.equal(result.ok,true)
   assert.deepEqual(result.data.messages[0],messages[0])
   assert.equal(result.data.messages[1].type,undefined)
   assert.equal(result.data.messages[1].imageUrl,undefined)
   assert.equal(result.data.messages[2].type,'FORM')
  })
 }finally{
  for(const [key,name] of [['mode','NODE_ENV'],['flag','TUVERSO_LIVE_REQUESTS_ENABLED'],['target','TUVERSO_INTERACTIONS_TEST_URL']]){
   if(old[key]===undefined)delete process.env[name]
   else process.env[name]=old[key]
  }
 }
})

test('PRINT FORM S2S uses the same endpoint, scoped bearer, deterministic idempotency; legacy FORM unchanged',async()=>{
 const oldFlag=process.env.TUVERSO_LIVE_REQUESTS_ENABLED,oldMode=process.env.NODE_ENV,oldTarget=process.env.TUVERSO_INTERACTIONS_TEST_URL
 process.env.TUVERSO_LIVE_REQUESTS_ENABLED='true'
 process.env.NODE_ENV='test'
 process.env.TUVERSO_INTERACTIONS_TEST_URL='http://127.0.0.1/tuverso'
 const form={action:'PRINT',title:'COMANDA',subtitle:'Pollos B3',
  fields:Array.from({length:10},(_,i)=>({variable:'Dato '+i,value:String(i)}))}
 const key=randomUUID()
 try{
  await withFetch(async(url,opts)=>{
   assert.equal(String(url),'http://127.0.0.1/tuverso/api/v1/conversations/'+xid+'/messages')
   assert.equal(opts.headers.Authorization,'Bearer '+token)
   assert.equal(opts.headers['Idempotency-Key'],key)
   assert.deepEqual(JSON.parse(opts.body),{type:'FORM',form})
   return ok({messageId:randomUUID(),created:true})
  },async()=>{
   const sent=await sendMobileInteractionMessage(token,xid,{type:'FORM',form,idempotencyKey:key})
   assert.equal(sent.ok,true)
  })
  const conventional={title:'Primer formulario',fields:[{variable:'Pedido',value:'1 pollo'}]}
  await withFetch(async(_url,opts)=>{
   assert.deepEqual(JSON.parse(opts.body),{type:'FORM',form:conventional})
   return ok({messageId:randomUUID(),created:true})
  },async()=>{
   assert.equal((await sendMobileInteractionMessage(token,xid,{
    type:'FORM',form:conventional,idempotencyKey:randomUUID()})).ok,true)
  })
  await withFetch(()=>{throw Error('Invalid PRINT must never send')},async()=>{
   for(const invalid of [
    {...form,action:'DELETE'},{...form,action:null},
    {...form,fields:[...form.fields,{variable:'Extra',value:'x'}]},
    {...form,fields:[{variable:'Sede',value:'Nogales'},{variable:'sede',value:'Otra'}]},
    {...form,imageUrl:'https://example.com/receipt'}
   ])await assert.rejects(()=>sendMobileInteractionMessage(token,xid,{
    type:'FORM',form:invalid,idempotencyKey:randomUUID()}),/TUVERSO_FORM_INVALID/)
  })
 }finally{
  if(oldFlag===undefined)delete process.env.TUVERSO_LIVE_REQUESTS_ENABLED
  else process.env.TUVERSO_LIVE_REQUESTS_ENABLED=oldFlag
  if(oldMode===undefined)delete process.env.NODE_ENV
  else process.env.NODE_ENV=oldMode
  if(oldTarget===undefined)delete process.env.TUVERSO_INTERACTIONS_TEST_URL
  else process.env.TUVERSO_INTERACTIONS_TEST_URL=oldTarget
 }
})
