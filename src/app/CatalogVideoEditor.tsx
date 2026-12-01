import {useEffect,useRef,useState} from 'react'

type Media = {videoId:string|null;enabled:boolean;width?:number;height?:number;durationSeconds?:number;sizeBytes?:number;recommended?:boolean}
type Props = {tenantId:string;targetId:string;kind:'products'|'promotions';onChanged:()=>void}
const LIMIT=2*1024*1024
export function CatalogVideoEditor({tenantId,targetId,kind,onChanged}:Props){
 const [media,setMedia]=useState<Media|null>(null)
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState<number|null>(null)
 const [error,setError]=useState(''),[version,setVersion]=useState(0)
 const uploadRef=useRef<XMLHttpRequest|null>(null)
 const endpoint=`/api/admin/tenants/${tenantId}/catalog-videos/${kind}/${targetId}`
 useEffect(()=>{
  let live=true
  setMedia(null);setError('')
  fetch(endpoint,{credentials:'include',cache:'no-store'}).then(async r=>{
   const data=await r.json()
   if(!r.ok)throw Error(data.error||'No se pudo consultar el video')
   if(live)setMedia(data)
  }).catch(e=>{if(live)setError(e instanceof Error?e.message:'Error de consulta')})
  return()=>{live=false;uploadRef.current?.abort()}
 },[endpoint])
 async function change(method:'PUT'|'DELETE',body?:unknown){
  setBusy(true);setError('')
  try{
   const response=await fetch(endpoint,{method,credentials:'include',
    ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
   const data=await response.json()
   if(!response.ok)throw Error(data.error||'No se pudo actualizar el video')
   setMedia(previous=>method==='DELETE'?{videoId:null,enabled:false}:{...(previous||{videoId:null,enabled:false}),...data})
   setVersion(v=>v+1)
   onChanged()
  }catch(e){setError(e instanceof Error?e.message:'No se pudo actualizar')}
  finally{setBusy(false)}
 }
 function upload(file:File){
  setError('')
  if(file.type!=='video/mp4'||file.size>LIMIT||file.size===0){
   setError('Se requiere MP4 H.264 sin audio, hasta 2 MiB');return
  }
  const xhr=new XMLHttpRequest();uploadRef.current=xhr
  setBusy(true);setProgress(0)
  xhr.open('POST',endpoint);xhr.withCredentials=true
  xhr.setRequestHeader('Content-Type','video/mp4')
  xhr.upload.onprogress=e=>{if(e.lengthComputable)setProgress(Math.round(e.loaded/e.total*100))}
  xhr.onload=()=>{
   try{
    const value=JSON.parse(xhr.responseText)
    if(xhr.status!==201)throw Error(value.error||'El video no fue aceptado')
    setMedia(value);setVersion(v=>v+1);if(value.enabled===true)onChanged()
   }catch(e){setError(e instanceof Error?e.message:'No se pudo publicar el archivo')}
   setBusy(false);setProgress(null);uploadRef.current=null
  }
  xhr.onerror=()=>{setError('Conexión interrumpida durante la carga');setBusy(false);setProgress(null);uploadRef.current=null}
  xhr.onabort=()=>{setBusy(false);setProgress(null);uploadRef.current=null}
  xhr.send(file)
 }
 const videoUrl=endpoint+'/preview?rev='+version
 return <section className="ops-video-editor" aria-label="Video opcional para la web" style={{padding:'16px',border:'1px solid var(--border, #ccd4df)',borderRadius:14,marginTop:14}}>
  <h4 style={{margin:'0 0 6px'}}>Video del {kind==='products'?'producto o combo':'anuncio promocional'} · Solo Web</h4>
  <p className="ops-hint">La fotografía principal se mantiene para Android y Web. Video MP4 H.264, sin audio y hasta 2 MiB. Recomendado: 960 × 720 (4:3), 6–8 segundos, 500 KB–1 MB; sin recorte automático.</p>
  <label> {media?.videoId?'Reemplazar video':'Cargar video'}
   <input type="file" accept="video/mp4,.mp4" disabled={busy} onChange={e=>{
    const f=e.target.files?.[0];e.target.value='';if(f)upload(f)
   }}/>
  </label>
  {progress!==null&&<div role="status" aria-live="polite" style={{marginTop:8}}>
   <progress value={progress} max={100} style={{width:'100%'}}/> {progress}%
  </div>}
  {media?.videoId&&<>
   <video key={media.videoId+':'+version} src={videoUrl} controls muted playsInline preload="metadata"
    style={{width:'100%',maxWidth:360,aspectRatio:'4 / 3',objectFit:'contain',display:'block',marginTop:12,borderRadius:10,background:'#0b1423'}}/>
   <p className="ops-hint">MP4 · {media.width} × {media.height} px · {media.durationSeconds} s · {((media.sizeBytes||0)/1024).toFixed(0)} KB</p>
   {media.width!==960||media.height!==720||!media.durationSeconds||media.durationSeconds<6||media.durationSeconds>8?
    <p className="ops-hint" role="status">Advertencia: el video no cumple todas las dimensiones o duración recomendadas. No se recortará automáticamente.</p>:null}
   <label className="ops-check"><input type="checkbox" checked={media.enabled===true} disabled={busy}
    onChange={e=>void change('PUT',{enabled:e.target.checked})}/>Publicar este video en la Web</label>
   <button className="button button-secondary" type="button" disabled={busy}
    onClick={()=>{if(window.confirm('¿Retirar el video? La fotografía y el producto se conservarán.'))void change('DELETE')}}>Eliminar video</button>
  </>}
  {error&&<p role="alert" className="ops-error">{error}</p>}
  <p className="ops-hint">Guarda y confirma la publicación del catálogo para reflejar el video en la Web, sin actualizar Android.</p>
 </section>
}
