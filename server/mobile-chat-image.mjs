import {createHmac,timingSafeEqual} from 'node:crypto'

export const CHAT_IMAGE_MAX_BYTES=5*1024*1024
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SIG=/^[0-9a-f]{64}$/
function signingKey(encoded){
 if(typeof encoded!=='string'||!encoded)throw Error('IMAGE_SIGNING_KEY_MISSING')
 const key=Buffer.from(encoded,'base64')
 if(key.length!==32||key.toString('base64')!==encoded)throw Error('IMAGE_SIGNING_KEY_INVALID')
 return key
}
function signature(imageId,secret){
 if(!UUID.test(imageId||''))throw Error('IMAGE_ID_INVALID')
 return createHmac('sha256',signingKey(secret))
  .update('integrador-chat-image-v1:'+imageId.toLowerCase()).digest('hex')
}
export function chatImageCapabilityPath(id,secret){
 return '/api/v1/mobile/chat-images/'+id+'?s='+signature(id,secret)
}
export function verifyChatImageCapability(id,sig,secret){
 if(!UUID.test(id||'')||!SIG.test(sig||''))return false
 try{return timingSafeEqual(Buffer.from(signature(id,secret),'hex'),Buffer.from(sig,'hex'))}
 catch{return false}
}
// Strict binary signature/containers: never trust client Content-Type or filename.
// No SVG, animated GIF, ZIP, executable, or arbitrary-file passthrough.
export function chatImageMime(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>CHAT_IMAGE_MAX_BYTES)return null
 if(bytes.length>=4&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff&&
    bytes[bytes.length-2]===0xff&&bytes[bytes.length-1]===0xd9)return 'image/jpeg'
 if(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&
    bytes.subarray(12,16).toString('ascii')==='IHDR'&&
    bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0&&
    bytes.subarray(bytes.length-8).equals(Buffer.from('0000000049454e44ae426082','hex').subarray(4)))
  return 'image/png'
 if(bytes.length>=20&&bytes.toString('ascii',0,4)==='RIFF'&&
    bytes.readUInt32LE(4)===bytes.length-8&&bytes.toString('ascii',8,12)==='WEBP'&&
    ['VP8 ','VP8L','VP8X'].includes(bytes.toString('ascii',12,16)))return 'image/webp'
 return null
}
export async function readChatImageBody(req){
 const chunks=[];let size=0
 for await(const chunk of req){
  size+=chunk.length
  if(size>CHAT_IMAGE_MAX_BYTES){
   const error=new Error('Imagen de chat supera 5 MB');error.code=413;throw error
  }
  chunks.push(chunk)
 }
 return Buffer.concat(chunks)
}
