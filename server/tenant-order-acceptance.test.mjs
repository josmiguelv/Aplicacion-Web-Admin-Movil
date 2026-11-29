import test from 'node:test'
import assert from 'node:assert/strict'
import {readAcceptanceSettings,saveAcceptanceSettings,acceptanceSettingsDefault,
 acceptanceDeadlineReached,recordInteractionAcceptance,interactionAcceptanceStatus} from './tenant-order-acceptance.mjs'

const tenant='11111111-1111-4111-8111-111111111111'
const interaction='22222222-2222-4222-8222-222222222222'
const app='com.example.pollos',store='33333333-3333-4333-8333-333333333333'
const identity={interactionId:interaction,tenantId:tenant,appId:app,storeId:store,accessHash:'a'.repeat(64)}

test('disabled by default; accepts boolean and 1–30 minute integer only',async()=>{
 const calls=[]
 const pool={async query(sql,args){calls.push({sql,args})
  if(sql.startsWith('SELECT enabled,minutes'))return {rows:[]}
  if(sql.startsWith('INSERT INTO tenant_order_acceptance_settings'))return {rows:[{enabled:args[1],minutes:args[2]}]}
  throw Error('Unexpected SQL')
 }}
 assert.deepEqual(acceptanceSettingsDefault(),{enabled:false,minutes:5})
 assert.deepEqual(await readAcceptanceSettings(pool,tenant),{enabled:false,minutes:5})
 for(const bad of [{enabled:true,minutes:0},{enabled:true,minutes:31},{enabled:true,minutes:1.5},
  {enabled:'true',minutes:5},{enabled:false,minutes:5,unknown:0},{}]){
  await assert.rejects(()=>saveAcceptanceSettings(pool,tenant,bad),{code:400})
 }
 assert.deepEqual(await saveAcceptanceSettings(pool,tenant,{enabled:true,minutes:3}),{enabled:true,minutes:3})
 assert.deepEqual(await saveAcceptanceSettings(pool,tenant,{enabled:false,minutes:3}),{enabled:false,minutes:3})
 assert.equal(calls.filter(x=>x.sql.startsWith('INSERT')).length,2)
})

test('legacy acceptance deadline applies only if switched on and after exact elapsed time',()=>{
 const started=new Date('2026-11-28T12:00:00.000Z')
 assert.equal(acceptanceDeadlineReached(started,{enabled:false,minutes:5},new Date('2026-11-28T14:00:00Z')),false)
 assert.equal(acceptanceDeadlineReached(started,{enabled:true,minutes:5},new Date('2026-11-28T12:04:59Z')),false)
 assert.equal(acceptanceDeadlineReached(started,{enabled:true,minutes:5},new Date('2026-11-28T12:05:00Z')),true)
 assert.equal(acceptanceDeadlineReached(undefined,{enabled:true,minutes:5}),false)
})

test('direct order captures deadline and never times out if accepted before deadline',async()=>{
 const started='2026-11-28T12:00:00.000Z'
 let snapshot=null
 const calls=[]
 const pool={async query(sql,args){calls.push({sql,args})
  if(sql.startsWith('SELECT enabled,minutes'))return {rows:[{enabled:true,minutes:2}]}
  if(sql.startsWith('INSERT INTO mobile_interaction_acceptance')){
   if(snapshot)return {rows:[]}
   snapshot={started_at:started,acceptance_minutes:args[5]}
   return {rows:[snapshot]}
  }
  if(sql.startsWith('SELECT started_at,acceptance_minutes'))return {rows:args[4]===identity.accessHash&&snapshot?[snapshot]:[]}
  throw Error('Unexpected SQL: '+sql)
 }}
 await recordInteractionAcceptance(pool,identity)
 await recordInteractionAcceptance(pool,identity)
 assert.equal(calls.find(x=>x.sql.startsWith('INSERT INTO mobile_interaction_acceptance')).args[4],identity.accessHash)
 const late=new Date('2026-11-28T12:02:01Z')
 const noDecision=await interactionAcceptanceStatus(pool,identity,[],late)
 assert.equal(noDecision.expired,true)
 assert.equal(noDecision.deadlineAt,'2026-11-28T12:02:00.000Z')
 const accepted=[{direction:'OUTBOUND',text:'Acepto',createdAt:'2026-11-28T12:01:59Z'}]
 assert.equal((await interactionAcceptanceStatus(pool,identity,accepted,late)).expired,false)
 const tooLate=[{direction:'OUTBOUND',text:'Aceptado',createdAt:'2026-11-28T12:02:01Z'}]
 assert.equal((await interactionAcceptanceStatus(pool,identity,tooLate,late)).expired,true)
 assert.equal((await interactionAcceptanceStatus(pool,{...identity,accessHash:'b'.repeat(64)},[],late)).enabled,false)
})

test('disabled interaction has no deadline',async()=>{
 const pool={async query(sql){
  if(sql.startsWith('SELECT enabled,minutes'))return {rows:[{enabled:false,minutes:5}]}
  if(sql.startsWith('INSERT INTO mobile_interaction_acceptance'))return {rows:[{started_at:new Date(),acceptance_minutes:null}]}
  if(sql.startsWith('SELECT started_at'))return {rows:[{started_at:new Date(),acceptance_minutes:null}]}
  throw Error('unexpected')
 }}
 await recordInteractionAcceptance(pool,identity)
 assert.deepEqual(await interactionAcceptanceStatus(pool,identity,[],new Date('2100-01-01Z')),
  {enabled:false,minutes:null,deadlineAt:null,expired:false})
})
