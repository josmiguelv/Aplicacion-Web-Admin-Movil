import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inspectVideo,videoPublicCatalog,mediaForVideo,videoRange,VIDEO_MAX_BYTES,readVideoBody} from './catalog-videos.mjs'
const box=(type,payload)=>{const h=Buffer.alloc(8);h.writeUInt32BE(payload.length+8);h.write(type,4);return Buffer.concat([h,payload])}
const full=(type,payload)=>box(type,payload)
export function syntheticMp4({width=960,height=720,duration=7,audio=false,lateMoov=false,codec='avc1'}={}){
 const ftyp=box('ftyp',Buffer.from('isom0000iso2'))
 const mv=Buffer.alloc(20);mv.writeUInt32BE(1000,12);mv.writeUInt32BE(duration*1000,16)
 const tk=Buffer.alloc(84);tk.writeUInt32BE(width*65536,76);tk.writeUInt32BE(height*65536,80)
 const hdlr=Buffer.alloc(12);hdlr.write('vide',8)
 const avcC=box('avcC',Buffer.from('0164001effe100','hex'))
 const sample=box(codec,Buffer.concat([Buffer.alloc(78),avcC]))
 const stsd=box('stsd',Buffer.concat([Buffer.alloc(4),Buffer.from('00000001','hex'),sample]))
 const trak=box('trak',Buffer.concat([box('tkhd',tk),box('mdia',Buffer.concat([
  box('hdlr',hdlr),box('minf',box('stbl',stsd))]))]))
 const moov=box('moov',Buffer.concat([box('mvhd',mv),trak,
  ...(audio?[box('trak',Buffer.concat([box('tkhd',tk),box('mdia',Buffer.concat([
   box('hdlr',Buffer.from('0000000000000000736f756e','hex')),box('minf',box('stbl',stsd))]))]))]:[])]))
 const mdat=box('mdat',Buffer.alloc(32))
 return Buffer.concat(lateMoov?[ftyp,mdat,moov]:[ftyp,moov,mdat])
}
test('video: progressive H.264 MP4 without audio is validated from binary, duration and dimensions',()=>{
 const m=inspectVideo(syntheticMp4())
 assert.equal(m.mimeType,'video/mp4');assert.equal(m.width,960);assert.equal(m.height,720)
 assert.equal(m.durationSeconds,7);assert.equal(m.recommended,true)
 const other=inspectVideo(syntheticMp4({width:1200,height:900}))
 assert.equal(other.recommended,false)
})
test('video: reject invalid signatures, audio tracks, bad codec, slowstart and over 2 MiB',()=>{
 for(const binary of [Buffer.from('<svg></svg>'),syntheticMp4({audio:true}),
  syntheticMp4({codec:'mp4v'}),syntheticMp4({lateMoov:true}),Buffer.alloc(VIDEO_MAX_BYTES+1)])
  assert.throws(()=>inspectVideo(binary))
})
test('video: image remains while opt-in media disappears exactly for Android including null promotion product',()=>{
 const media=mediaForVideo({video_id:'11111111-1111-4111-8111-111111111111',
  video_enabled:true,width:960,height:720,duration_seconds:7,size_bytes:800000},
  'https://integrador.integra-b2g.com/api/v1/mobile/images/any')
 assert.equal(media.videoEnabled,true)
 assert.equal(media.posterUrl.includes('/images/'),true)
 assert.equal(mediaForVideo({video_id:media.videoUrl,video_enabled:false},'/image'),null)
 const base={appId:'com.integrab2g.pollosb3',products:[{id:'p',image_url:'/img',media}],
  promotions:[{id:'a',media,product:{id:'p',imageUrl:'/img',media}},{id:'b',product:null}]}
 const android=videoPublicCatalog(base)
 assert.deepEqual(android,{appId:base.appId,products:[{id:'p',image_url:'/img'}],
  promotions:[{id:'a',product:{id:'p',imageUrl:'/img'}},{id:'b',product:null}]})
 assert.deepEqual(videoPublicCatalog(base,{includeVideo:true}),base)
})
test('video: accurate 206 ranges, suffix ranges, 416 invalid ranges',()=>{
 assert.deepEqual(videoRange(100,'bytes=20-39'),{start:20,end:39,status:206})
 assert.deepEqual(videoRange(100,'bytes=-4'),{start:96,end:99,status:206})
 assert.deepEqual(videoRange(100,'bytes=98-200'),{start:98,end:99,status:206})
 assert.equal(videoRange(100,'bytes=999-1000'),null)
 assert.equal(videoRange(100,'bytes=0-4,6-8'),null)
})
test('video: 2 MiB streamed cap is enforced before storing',async()=>{
 const req=parts=>({async *[Symbol.asyncIterator](){for(const b of parts)yield b}})
 assert.equal((await readVideoBody(req([Buffer.alloc(100)]))).length,100)
 await assert.rejects(()=>readVideoBody(req([Buffer.alloc(VIDEO_MAX_BYTES),Buffer.alloc(1)])),{code:413})
})
