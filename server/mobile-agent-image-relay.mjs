const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HEX=/^[a-f0-9]{64}$/i

/** Relay only images signed by the TU VERSO mobile media authority.
 * Never fetch, transform or invent an image URL.
 */
export function verifiedAgentImageUrl(value){
 if(typeof value!=='string'||value.length>520)return null
 try{
  const u=new URL(value)
  const parts=u.pathname.split('/')
  if(u.origin!=='https://api.tuverso.integra-b2g.com'||u.username||u.password||u.hash||
    parts.length!==6||parts[1]!=='api'||parts[2]!=='v1'||
    parts[3]!=='mobile-agent-images'||!UUID.test(parts[4])||!UUID.test(parts[5])||
    u.searchParams.size!==1||!HEX.test(u.searchParams.get('s')||''))return null
  return value // Preserve TU VERSO's signed URL byte-for-byte; never reconstruct
 }catch{return null}
}
export function projectVerifiedAgentChatMessages(messages){
 return messages.filter(m=>m.direction==='OUTBOUND').map(m=>{
  const image=m.type==='IMAGE'?verifiedAgentImageUrl(m.imageUrl):null
  return {id:m.id,text:m.text,createdAt:m.createdAt,
   ...(image?{type:'IMAGE',imageUrl:image}:{})}
 })
}
