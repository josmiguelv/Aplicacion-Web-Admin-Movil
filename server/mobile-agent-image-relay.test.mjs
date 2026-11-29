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
