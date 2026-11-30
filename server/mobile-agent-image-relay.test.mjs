import test from 'node:test'
import assert from 'node:assert/strict'
import {verifiedAgentImageUrl,projectVerifiedAgentChatMessages} from './mobile-agent-image-relay.mjs'

const base='https://api.tuverso.integra-b2g.com/api/v1/mobile-agent-images/'
const a='4fd05b0d-c64b-4995-ad1a-2527a7cc4b16'
const b='eefaf9f3-f8a7-4f12-9091-d0483098b3e7'
const signed=base+a+'/'+b+'?s='+'a'.repeat(64)

test('only exact signed TuVerso image capability is relayed',()=>{
 assert.equal(verifiedAgentImageUrl(signed),signed)
 for(const url of [
  'http://api.tuverso.integra-b2g.com'+signed.slice('https://api.tuverso.integra-b2g.com'.length),
  signed.replace('api.tuverso.integra-b2g.com','evil.example.com'),
  signed.replace('a'.repeat(64),'abc'),
  signed+'&debug=1',
  signed.replace('/mobile-agent-images/','/mobile-payment-receipts/'),
  signed+'#fragment',
 ])assert.equal(verifiedAgentImageUrl(url),null)
})

test('image available only on verified OUTBOUND row; text and decisions preserved',()=>{
 const result=projectVerifiedAgentChatMessages([
  {id:'m1',text:'📷 Imagen',type:'IMAGE',imageUrl:signed,createdAt:'2026-11-29'},
  {id:'m2',text:'aceptar',createdAt:'2026-11-29',direction:'OUTBOUND'},
  {id:'m3',text:'rechazar',direction:'INBOUND',createdAt:'2026-11-29'},
 ].map(m=>({direction:'OUTBOUND',...m})))
 assert.deepEqual(result,[
  {id:'m1',text:'📷 Imagen',createdAt:'2026-11-29',type:'IMAGE',imageUrl:signed},
  {id:'m2',text:'aceptar',createdAt:'2026-11-29'},
 ])
})

test('same outbound ID upgrades from text-only to IMAGE without duplicate or URL mutation',()=>{
 const messageId='88c62dc4-1848-4dbb-8eb7-3c5a64ef83c3'
 const base={id:messageId,direction:'OUTBOUND',text:'📷 Imagen',createdAt:'2026-11-30T21:00:00.000Z'}
 const initial=projectVerifiedAgentChatMessages([base])
 const canonical=projectVerifiedAgentChatMessages([{...base,type:'IMAGE',imageUrl:signed}])
 assert.equal(initial.length,1)
 assert.equal(canonical.length,1)
 assert.equal(initial[0].id,canonical[0].id)
 assert.equal(canonical[0].imageUrl,signed)
 assert.equal(canonical[0].type,'IMAGE')
 assert.equal(canonical[0].text,'📷 Imagen')
})
