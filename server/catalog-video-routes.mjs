import {inspectVideo,readVideoBody,videoRange} from './catalog-videos.mjs'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const bad=(code,message)=>Object.assign(new Error(message),{code})
const kindTable={products:{target:'products',binding:'catalog_product_videos',key:'product_id'},
 promotions:{target:'promotions',binding:'catalog_promotion_videos',key:'promotion_id'}}
export const corsVideoHeaders=origin=>({
 ...(origin==='https://pollosb3.com'||origin==='https://www.pollosb3.com'?
  {'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{'Vary':'Origin'}),
 'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
 'Accept-Ranges':'bytes','Content-Type':'video/mp4','X-Content-Type-Options':'nosniff',
 'Cache-Control':'public,max-age=31536000,immutable'
})
export function sendVideo(req,res,row,{publicRead=false}={}){
 const bytes=row.content,range=videoRange(bytes.length,req.headers.range)
 const headers=publicRead?corsVideoHeaders(req.headers.origin):
  {'Accept-Ranges':'bytes','Content-Type':'video/mp4','X-Content-Type-Options':'nosniff',
   'Cache-Control':'private,no-store'}
 if(!range){res.writeHead(416,{...headers,'Content-Range':`bytes */${bytes.length}`});return res.end()}
 const payload=bytes.subarray(range.start,range.end+1)
 res.writeHead(range.status,{...headers,'Content-Length':payload.length,
  ...(range.status===206?{'Content-Range':`bytes ${range.start}-${range.end}/${bytes.length}`}:{})})
 return res.end(req.method==='HEAD'?undefined:payload)
}
export function createCatalogVideoRoutes({pool,tenantOf,json,actor=()=>null}){
 return async function route({req,res,url,user}){
  const admin=/^\/api\/admin\/tenants\/([0-9a-f-]{36})\/catalog-videos\/(products|promotions)\/([0-9a-f-]{36})(?:\/preview)?$/i.exec(url.pathname)
  if(admin){
   if(!user)return false
   const tenantId=admin[1],kind=admin[2],id=admin[3],spec=kindTable[kind]
   await tenantOf(user,tenantId)
   const preview=url.pathname.endsWith('/preview')
   if(preview){
    if(!['GET','HEAD'].includes(req.method))throw bad(405,'Método no permitido')
    const x=await pool.query(`SELECT v.content FROM ${spec.binding} m
     JOIN catalog_video_assets v ON v.id=m.video_id AND v.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.${spec.key}=$2`,[tenantId,id])
    if(x.rowCount!==1)throw bad(404,'Video no encontrado')
    sendVideo(req,res,x.rows[0])
    return true
   }
   if(req.method==='GET'){
    const x=await pool.query(`SELECT m.video_id AS "videoId",m.enabled,
      v.width,v.height,v.duration_seconds AS "durationSeconds",v.size_bytes AS "sizeBytes"
      FROM ${spec.binding} m JOIN catalog_video_assets v ON v.id=m.video_id AND v.tenant_id=m.tenant_id
      WHERE m.tenant_id=$1 AND m.${spec.key}=$2`,[tenantId,id])
    json(res,200,x.rows[0]||{videoId:null,enabled:false});return true
   }
   if(req.method==='POST'){
    if(req.headers['content-type']!=='video/mp4')throw bad(415,'Se requiere video/mp4')
    const bytes=await readVideoBody(req),meta=inspectVideo(bytes)
    const client=await pool.connect()
    try{
     await client.query('BEGIN')
     const exists=await client.query(`SELECT id FROM ${spec.target} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,id])
     if(exists.rowCount!==1)throw bad(404,'Producto o promoción inexistente')
     // The primary photograph remains obligatory for publishing any video.
     const image=await client.query(kind==='products'?
      'SELECT image_url FROM products WHERE tenant_id=$1 AND id=$2':
      `SELECT pr.image_url FROM promotions p JOIN products pr ON pr.tenant_id=p.tenant_id
       AND pr.id=p.product_id WHERE p.tenant_id=$1 AND p.id=$2`,[tenantId,id])
     if(image.rowCount!==1||!image.rows[0].image_url)throw bad(409,'Agrega primero la fotografía principal')
     const inserted=await client.query(`INSERT INTO catalog_video_assets
      (tenant_id,content,width,height,duration_seconds,size_bytes)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[tenantId,bytes,meta.width,meta.height,meta.durationSeconds,meta.sizeBytes])
     const videoId=inserted.rows[0].id
     const previous=await client.query(`SELECT video_id,enabled FROM ${spec.binding}
      WHERE tenant_id=$1 AND ${spec.key}=$2`,[tenantId,id])
     const enabled=previous.rows[0]?.enabled===true
     await client.query(`INSERT INTO ${spec.binding}(tenant_id,${spec.key},video_id,enabled)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(tenant_id,${spec.key}) DO UPDATE SET video_id=EXCLUDED.video_id,
      enabled=EXCLUDED.enabled,updated_at=now()`,[tenantId,id,videoId,enabled])
     if(previous.rows[0]?.video_id){
      await client.query(`DELETE FROM catalog_video_assets a WHERE a.id=$1 AND a.tenant_id=$2
       AND a.published_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM catalog_product_videos p WHERE p.video_id=a.id)
       AND NOT EXISTS(SELECT 1 FROM catalog_promotion_videos p WHERE p.video_id=a.id)`,
       [previous.rows[0].video_id,tenantId])
     }
     await client.query(`INSERT INTO admin_audit(tenant_id,actor_user_id,action,target_id)
      VALUES($1,$2,$3,$4)`,[tenantId,user.id,'CATALOG_VIDEO_UPLOADED',videoId])
     await client.query('COMMIT')
     json(res,201,{videoId,enabled,...meta,previewUrl:url.pathname+'/preview'})
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
    return true
   }
   if(req.method==='PUT'){
    let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024)throw bad(413,'Solicitud demasiado grande')}
    let value;try{value=JSON.parse(raw)}catch{throw bad(400,'JSON inválido')}
    if(!value||typeof value.enabled!=='boolean'||Object.keys(value).length!==1)throw bad(400,'Estado de publicación inválido')
    const client=await pool.connect()
    try{
     await client.query('BEGIN')
     const result=await client.query(`UPDATE ${spec.binding} SET enabled=$3,updated_at=now()
      WHERE tenant_id=$1 AND ${spec.key}=$2 RETURNING video_id,enabled`,[tenantId,id,value.enabled])
     if(result.rowCount!==1)throw bad(404,'Video no encontrado')
     await client.query(`INSERT INTO admin_audit(tenant_id,actor_user_id,action,target_id)
      VALUES($1,$2,$3,$4)`,[tenantId,user.id,'CATALOG_VIDEO_SETTING',result.rows[0].video_id])
     await client.query('COMMIT')
     json(res,200,{videoId:result.rows[0].video_id,enabled:result.rows[0].enabled})
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
    return true
   }
   if(req.method==='DELETE'){
    const client=await pool.connect()
    try{
     await client.query('BEGIN')
     const result=await client.query(`DELETE FROM ${spec.binding}
      WHERE tenant_id=$1 AND ${spec.key}=$2 RETURNING video_id`,[tenantId,id])
     if(result.rowCount!==1)throw bad(404,'Video no encontrado')
     // Never delete a shared or already published immutable URL.
     await client.query(`DELETE FROM catalog_video_assets a WHERE a.id=$1 AND a.tenant_id=$2
      AND a.published_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM catalog_product_videos p WHERE p.video_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM catalog_promotion_videos p WHERE p.video_id=a.id)`,
      [result.rows[0].video_id,tenantId])
     await client.query('INSERT INTO admin_audit(tenant_id,actor_user_id,action,target_id) VALUES($1,$2,$3,$4)',
      [tenantId,user.id,'CATALOG_VIDEO_REMOVED',result.rows[0].video_id])
     await client.query('COMMIT')
     json(res,200,{removed:true})
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
    return true
   }
   throw bad(405,'Método no permitido')
  }
  const publicMatch=/^\/api\/v1\/mobile\/videos\/([0-9a-f-]{36})$/i.exec(url.pathname)
  if(!publicMatch)return false
  if(req.method==='OPTIONS'){res.writeHead(204,corsVideoHeaders(req.headers.origin));res.end();return true}
  if(!['GET','HEAD'].includes(req.method))throw bad(405,'Método no permitido')
  if(url.searchParams.size!==1||url.searchParams.get('v')!==publicMatch[1])throw bad(404,'Versión de video desconocida')
  const result=await pool.query(`SELECT a.content FROM catalog_video_assets a JOIN tenants t
   ON t.id=a.tenant_id AND t.active=true
   WHERE a.id=$1 AND a.published_at IS NOT NULL`,[publicMatch[1]])
  if(result.rowCount!==1)throw bad(404,'Video no publicado')
  sendVideo(req,res,result.rows[0],{publicRead:true})
  return true
 }
}
