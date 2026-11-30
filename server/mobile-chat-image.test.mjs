import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chatImageMime,CHAT_IMAGE_MAX_BYTES,chatImageCapabilityPath,verifyChatImageCapability,readChatImageBody} from './mobile-chat-image.mjs'
const master=Buffer.alloc(32,7).toString('base64')
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const jpeg=Buffer.from('ffd8ffe0000000000000ffd9','hex')
const png=Buffer.concat([
 Buffer.from('89504e470d0a1a0a','hex'),
 Buffer.from('0000000d4948445200000001000000010806000000','hex'),
 Buffer.from('0000000049454e44ae426082','hex')])
const webp=Buffer.from('524946460c000000574542505650382000000000','hex')
test('chat image: JPEG PNG WebP real signatures, no SVG/ZIP, no oversized media',()=>{
 assert.equal(chatImageMime(jpeg),'image/jpeg')
 assert.equal(chatImageMime(png),'image/png')
 assert.equal(chatImageMime(webp),'image/webp')
 for(const bad of [Buffer.from('<svg></svg>'),Buffer.from('PK'.padEnd(30,'.')),Buffer.alloc(CHAT_IMAGE_MAX_BYTES+1),Buffer.from('ffd8ffe00000000000000000','hex')]){
  assert.equal(chatImageMime(bad),null)
 }
})
test('chat image: separate persistent capability signature rejects tampering',()=>{
 const path=chatImageCapabilityPath(id,master)
 const signature=new URL('https://integrador.integra-b2g.com'+path).searchParams.get('s')
 assert.match(path,/^\/api\/v1\/mobile\/chat-images\//)
 assert.equal(verifyChatImageCapability(id,signature,master),true)
 assert.equal(verifyChatImageCapability(id,(signature[0]==='0'?'1':'0')+signature.slice(1),master),false)
 assert.equal(verifyChatImageCapability('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',signature,master),false)
})
test('chat image: streamed upload enforces 5 MB before storing',async()=>{
 const makeStream=parts=>({async *[Symbol.asyncIterator](){for(const p of parts)yield p}})
 const exact=await readChatImageBody(makeStream([Buffer.alloc(CHAT_IMAGE_MAX_BYTES)]))
 assert.equal(exact.length,CHAT_IMAGE_MAX_BYTES)
 await assert.rejects(()=>readChatImageBody(makeStream([Buffer.alloc(CHAT_IMAGE_MAX_BYTES),Buffer.from([1])])),{code:413})
})
