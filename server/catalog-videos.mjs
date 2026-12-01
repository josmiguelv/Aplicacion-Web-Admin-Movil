// Bounded MP4 inspection and Range delivery for WEB-ONLY catalogue videos.
// No transcoding: refuse non-progressive/non-H.264/audio media before persistence.
export const VIDEO_MAX_BYTES=2*1024*1024
export const VIDEO_MIME='video/mp4'
const fail=(code,message)=>Object.assign(new Error(message),{code})
function boxes(b,from=0,to=b.length){
 const result=[];let pos=from
 while(pos+8<=to){
  const n=b.readUInt32BE(pos),type=b.toString('ascii',pos+4,pos+8)
  if(n===1||n<8||pos+n>to)throw fail(415,'Contenedor MP4 inválido')
  result.push({type,start:pos+8,end:pos+n})
  pos+=n
 }
 if(pos!==to)throw fail(415,'Estructura MP4 incompleta')
 return result
}
const pick=(b,list,key)=>list.find(x=>x.type===key)
const children=(b,box)=>box?boxes(b,box.start,box.end):[]
const durationFrom=(b,p)=>{
 const v=b[p]
 if(v===0)return {scale:b.readUInt32BE(p+12),units:b.readUInt32BE(p+16)}
 if(v===1)return {scale:b.readUInt32BE(p+20),units:Number(b.readBigUInt64BE(p+24))}
 throw fail(415,'Tiempo MP4 inválido')
}
function track(b,box){
 const top=children(b,box),tkhd=pick(b,top,'tkhd'),mdia=pick(b,top,'mdia')
 if(!tkhd||!mdia||tkhd.end-tkhd.start<44)throw fail(415,'Pista MP4 incompleta')
 const media=children(b,mdia),hdlr=pick(b,media,'hdlr'),minf=pick(b,media,'minf')
 if(!hdlr||hdlr.end-hdlr.start<12||!minf)throw fail(415,'Tipo de pista inválido')
 const kind=b.toString('ascii',hdlr.start+8,hdlr.start+12)
 if(kind!=='vide')return {kind}
 const stbl=pick(b,children(b,minf),'stbl')
 const stsd=pick(b,children(b,stbl),'stsd')
 if(!stsd||stsd.end-stsd.start<16)throw fail(415,'Códec de video no identificado')
 const entries=boxes(b,stsd.start+8,stsd.end)
 if(entries.length!==1||entries[0].type!=='avc1'||entries[0].end-entries[0].start<86)
  throw fail(415,'Se requiere H.264 (avc1)')
 const decoder=pick(b,boxes(b,entries[0].start+78,entries[0].end),'avcC')
 if(!decoder||decoder.end-decoder.start<7||b[decoder.start]!==1)
  throw fail(415,'Parámetros H.264 (avcC) inválidos')
 const offset=tkhd.start
 const v=b[offset]
 const width=b.readUInt32BE(tkhd.end-8)/65536
 const height=b.readUInt32BE(tkhd.end-4)/65536
 if(![0,1].includes(v)||!Number.isInteger(width)||!Number.isInteger(height)||
    width<2||height<2||width>1920||height>1920)throw fail(415,'Resolución MP4 inválida')
 return {kind,width,height,codec:'H.264'}
}
export function inspectVideo(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length>VIDEO_MAX_BYTES)throw fail(413,'Video mayor que 2 MiB')
 if(bytes.length<128)throw fail(415,'Video MP4 inválido')
 let top
 try{top=boxes(bytes)}catch(error){if(error.code)throw error;throw fail(415,'Video MP4 inválido')}
 const ftyp=pick(bytes,top,'ftyp'),moov=pick(bytes,top,'moov'),mdat=pick(bytes,top,'mdat')
 if(!ftyp||!moov||!mdat||top.indexOf(moov)>top.indexOf(mdat)||ftyp.end-ftyp.start<8)
  throw fail(415,'MP4 debe ser progresivo (moov antes de mdat)')
 if(!['isom','iso2','mp41','mp42','avc1','M4V '].includes(bytes.toString('ascii',ftyp.start,ftyp.start+4)))
  throw fail(415,'Formato de video no compatible')
 try{
  const sections=children(bytes,moov),mvhd=pick(bytes,sections,'mvhd')
  if(!mvhd)throw fail(415,'Duración MP4 ausente')
  const {scale,units}=durationFrom(bytes,mvhd.start),duration=units/scale
  if(!Number.isFinite(duration)||duration<0.5||duration>15)throw fail(415,'Duración permitida: 0.5 a 15 segundos')
  const tracks=sections.filter(x=>x.type==='trak').map(x=>track(bytes,x))
  if(tracks.length!==1||tracks[0].kind!=='vide')
   throw fail(415,'Video debe tener una única pista de video y no contener audio')
  const {width,height,codec}=tracks[0]
  return {mimeType:VIDEO_MIME,width,height,codec,durationSeconds:Math.round(duration*100)/100,
    sizeBytes:bytes.length,aspectRatio:width*3===height*4?'4:3':`${width}:${height}`,
    recommended:width===960&&height===720&&duration>=6&&duration<=8}
 }catch(error){if(error.code)throw error;throw fail(415,'Metadatos MP4 inválidos')}
}
export async function readVideoBody(req){
 const chunks=[];let count=0
 for await(const chunk of req){
  count+=chunk.length
  if(count>VIDEO_MAX_BYTES)throw fail(413,'Video mayor que 2 MiB')
  chunks.push(chunk)
 }
 return Buffer.concat(chunks)
}
export function mediaForVideo(row,posterUrl,origin='https://integrador.integra-b2g.com'){
 if(!row?.video_id||row.video_enabled!==true||!posterUrl)return null
 const uuid=row.video_id
 return {videoUrl:origin+'/api/v1/mobile/videos/'+uuid+'?v='+uuid,
  videoEnabled:true,posterUrl,mimeType:'video/mp4',width:row.width,height:row.height,
  aspectRatio:row.width*3===row.height*4?'4:3':`${row.width}:${row.height}`,
  durationSeconds:Number(row.duration_seconds),sizeBytes:row.size_bytes}
}
export function videoPublicCatalog(payload,{includeVideo=false}={}){
 if(includeVideo)return payload
 return {...payload,
  products:(payload.products||[]).map(({media,...product})=>product),
  promotions:(payload.promotions||[]).map(({media,product,...promotion})=>({
   ...promotion,...(product===undefined?{}:{product:product===null?null:
    (({media,...rest})=>rest)(product)})
  }))}
}
export function videoRange(total,header){
 if(!header)return {start:0,end:total-1,status:200}
 const match=/^bytes=(\d*)-(\d*)$/.exec(header)
 if(!match||(!match[1]&&!match[2]))return null
 let start,end
 if(!match[1]){const last=Number(match[2]);if(!Number.isSafeInteger(last)||last<1)return null;start=Math.max(0,total-last);end=total-1}
 else{start=Number(match[1]);end=match[2]?Number(match[2]):total-1}
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=total||start<0||start>end)return null
 return {start,end:Math.min(end,total-1),status:206}
}
