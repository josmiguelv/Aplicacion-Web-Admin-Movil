import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createCatalogVideoRoutes,sendVideo,corsVideoHeaders} from './catalog-video-routes.mjs'
import {syntheticMp4} from './catalog-videos.test.mjs'
const tenant=randomUUID(),other=randomUUID(),product=randomUUID(),promo=randomUUID()
const user={id:randomUUID(),tenant_id:tenant,role:'TENANT_ADMIN'}
const file=syntheticMp4()
function harness(){
 const assets=new Map(),bindings=new Map(),messages=[],queries=[]
 const pool={
  async connect(){return {query:perform,release(){}}},
  query:perform
 }
 async function perform(sql,args=[]){
  queries.push({sql,args})
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rowCount:0,rows:[]}
  if(sql.startsWith('SELECT id FROM products')||sql.startsWith('SELECT id FROM promotions')){
   return {rowCount:1,rows:[{id:args[1]}]}
  }
  if(sql.startsWith('SELECT image_url FROM products')||sql.startsWith('SELECT pr.image_url FROM promotions'))
   return {rowCount:1,rows:[{image_url:'/api/v1/mobile/images/poster'}]}
  if(sql.startsWith('INSERT INTO catalog_video_assets')){
   const id=randomUUID()
   assets.set(id,{id,tenant_id:args[0],content:args[1],width:args[2],height:args[3],
    duration_seconds:args[4],size_bytes:args[5],published_at:null})
   return {rowCount:1,rows:[{id}]}
  }
  if(sql.startsWith('SELECT video_id,enabled FROM catalog_')){
   const row=bindings.get(args.join('|'));return {rowCount:row?1:0,rows:row?[row]:[]}
  }
  if(sql.startsWith('DELETE FROM catalog_video_assets a')){
   const row=assets.get(args[0])
   if(row&&!row.published_at&&![...bindings.values()].some(v=>v.video_id===args[0]))
    assets.delete(args[0])
   return {rowCount:1,rows:[]}
  }
  if(sql.startsWith('INSERT INTO catalog_product_videos')||sql.startsWith('INSERT INTO catalog_promotion_videos')){
   bindings.set([args[0],args[1]].join('|'),{video_id:args[2],enabled:args[3]})
   return {rowCount:1,rows:[]}
  }
  if(sql.startsWith('UPDATE catalog_product_videos')||sql.startsWith('UPDATE catalog_promotion_videos')){
   const key=[args[0],args[1]].join('|'),row=bindings.get(key)
   if(!row)return {rowCount:0,rows:[]}
   row.enabled=args[2]
   return {rowCount:1,rows:[row]}
  }
  if(sql.startsWith('DELETE FROM catalog_product_videos')||sql.startsWith('DELETE FROM catalog_promotion_videos')){
   const key=[args[0],args[1]].join('|'),row=bindings.get(key)
   bindings.delete(key);return {rowCount:row?1:0,rows:row?[row]:[]}
  }
  if(sql.includes('SELECT m.video_id AS "videoId"')){
   const row=bindings.get([args[0],args[1]].join('|'))
   const asset=row?assets.get(row.video_id):null
   return {rowCount:row?1:0,rows:row?[{videoId:row.video_id,enabled:row.enabled,
    width:asset.width,height:asset.height,durationSeconds:asset.duration_seconds,
    sizeBytes:asset.size_bytes}]:[]}
  }
  if(sql.includes('SELECT v.content FROM catalog_')){
   const row=bindings.get([args[0],args[1]].join('|'))
   return {rowCount:row?1:0,rows:row?[{content:assets.get(row.video_id).content}]:[]}
  }
  if(sql.startsWith('INSERT INTO admin_audit'))return {rowCount:1,rows:[]}
  if(sql.includes('SELECT a.content FROM catalog_video_assets')){
   const found=assets.get(args[0])
   return {rowCount:found?.published_at?1:0,rows:found?.published_at?[found]:[]}
  }
  throw Error('unexpected SQL '+sql.slice(0,95))
 }
 const route=createCatalogVideoRoutes({pool,tenantOf:async(auth,id)=>{
  if(auth.tenant_id!==id)throw Object.assign(new Error('Sin acceso'),{code:403})
 },json:(res,code,body)=>{res.reply={code,body}}})
 const call=async(method,path,{raw=file,headers={},actor=user}={})=>{
  const req={method,headers,async *[Symbol.asyncIterator](){yield raw}}
  const res={writeHead(status,headers){this.status=status;this.headers=headers},
   end(data){this.data=data},reply:null}
  await route({req,res,url:new URL('http://local'+path),user:actor})
  return res
 }
 return {call,assets,bindings,queries}
}
const path=(kind='products',id=product,t=tenant)=>
 '/api/admin/tenants/'+t+'/catalog-videos/'+kind+'/'+id
test('admin video: upload, metadata, replacement, toggle and removal preserve product image',async()=>{
 const h=harness(),url=path()
 const first=await h.call('POST',url,{headers:{'content-type':'video/mp4'}})
 assert.equal(first.reply.code,201);assert.equal(first.reply.body.enabled,false)
 const firstId=first.reply.body.videoId
 const before=await h.call('GET',url)
 assert.equal(before.reply.body.videoId,firstId)
 const switched=await h.call('PUT',url,{raw:Buffer.from('{"enabled":true}')})
 assert.equal(switched.reply.body.enabled,true)
 const second=await h.call('POST',url,{headers:{'content-type':'video/mp4'}})
 assert.equal(second.reply.code,201);assert.notEqual(second.reply.body.videoId,firstId)
 assert.equal(second.reply.body.enabled,true)
 const preview=await h.call('GET',url+'/preview',{headers:{range:'bytes=0-9'}})
 assert.equal(preview.status,206);assert.equal(preview.data.length,10)
 const removed=await h.call('DELETE',url)
 assert.equal(removed.reply.body.removed,true)
 assert.equal(h.queries.some(q=>q.sql.includes('UPDATE products SET image_url')),false)
 assert.equal(h.assets.size,0) // only unpublished and unreferenced bytes may be reclaimed
})
test('admin video: promotion has independent scoped attachment and wrong tenant is denied',async()=>{
 const h=harness()
 const p=await h.call('POST',path('promotions',promo),{headers:{'content-type':'video/mp4'}})
 assert.equal(p.reply.code,201)
 await assert.rejects(()=>h.call('GET',path('products',product,other)),{code:403})
 assert.equal(h.bindings.size,1)
})
test('public media: only published files, range 206, immutable caching and permitted CORS',async()=>{
 const h=harness(),p=await h.call('POST',path(),{headers:{'content-type':'video/mp4'}})
 const id=p.reply.body.videoId,endpoint='/api/v1/mobile/videos/'+id+'?v='+id
 await assert.rejects(()=>h.call('GET',endpoint),{code:404})
 h.assets.get(id).published_at=new Date()
 const r=await h.call('GET',endpoint,{headers:{range:'bytes=5-15',origin:'https://pollosb3.com'}})
 assert.equal(r.status,206);assert.equal(r.data.length,11)
 assert.equal(r.headers['Content-Type'],'video/mp4')
 assert.equal(r.headers['Access-Control-Allow-Origin'],'https://pollosb3.com')
 assert.match(r.headers['Cache-Control'],/immutable/)
 const head=await h.call('HEAD',endpoint)
 assert.equal(head.status,200);assert.equal(head.data,undefined)
 const badRange=await h.call('GET',endpoint,{headers:{range:'bytes=100000-'}})
 assert.equal(badRange.status,416)
 assert.equal(corsVideoHeaders('https://evil.example')['Access-Control-Allow-Origin'],undefined)
})
test('admin video: reject fake MIME before store, oversized files fail 413',async()=>{
 const h=harness()
 await assert.rejects(()=>h.call('POST',path(),{headers:{'content-type':'image/jpeg'}}),{code:415})
 await assert.rejects(()=>h.call('POST',path(),{headers:{'content-type':'video/mp4'},raw:Buffer.alloc(2*1024*1024+1)}),{code:413})
 assert.equal(h.assets.size,0)
})
