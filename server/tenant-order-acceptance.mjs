const DEFAULT={enabled:false,minutes:5}
export const acceptanceSettingsDefault=()=>({...DEFAULT})
export const validAcceptanceSettings=input=>
 input&&typeof input==='object'&&!Array.isArray(input)&&
 Object.keys(input).length===2&&
 Object.keys(input).every(key=>['enabled','minutes'].includes(key))&&
 typeof input.enabled==='boolean'&&Number.isInteger(input.minutes)&&
 input.minutes>=1&&input.minutes<=30
export async function readAcceptanceSettings(pool,tenantId){
 const result=await pool.query('SELECT enabled,minutes FROM tenant_order_acceptance_settings WHERE tenant_id=$1',[tenantId])
 const row=result.rows[0]
 return row?{enabled:row.enabled===true,minutes:Number(row.minutes)}:acceptanceSettingsDefault()
}
export async function saveAcceptanceSettings(pool,tenantId,input){
 if(!validAcceptanceSettings(input))throw Object.assign(new Error('Configura un tiempo entre 1 y 30 minutos y selecciona si el límite está activo'),{code:400})
 const updated=await pool.query(`INSERT INTO tenant_order_acceptance_settings (tenant_id,enabled,minutes)
 VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE
 SET enabled=EXCLUDED.enabled,minutes=EXCLUDED.minutes,updated_at=now()
 RETURNING enabled,minutes`,[tenantId,input.enabled,input.minutes])
 return {enabled:updated.rows[0].enabled,minutes:Number(updated.rows[0].minutes)}
}
export const acceptanceDeadlineReached=(startedAt,settings,at=new Date())=>
 settings?.enabled===true&&Number.isInteger(settings.minutes)&&settings.minutes>=1&&
 Number.isFinite(new Date(startedAt).getTime())&&
 new Date(startedAt).getTime()+settings.minutes*60000<=at.getTime()

export async function recordInteractionAcceptance(pool,{interactionId,tenantId,appId,storeId,accessHash}){
 const policy=await readAcceptanceSettings(pool,tenantId)
 const result=await pool.query(`INSERT INTO mobile_interaction_acceptance
  (interaction_id,tenant_id,app_id,store_id,access_hash,acceptance_minutes)
  VALUES($1,$2,$3,$4,$5,$6)
  ON CONFLICT(interaction_id) DO NOTHING
  RETURNING started_at,acceptance_minutes`,[
   interactionId,tenantId,appId,storeId,accessHash,policy.enabled?policy.minutes:null
  ])
 return result.rows[0]??null
}
export async function interactionAcceptanceStatus(pool,{interactionId,tenantId,appId,storeId,accessHash},messages,at=new Date()){
 const result=await pool.query(`SELECT started_at,acceptance_minutes FROM mobile_interaction_acceptance
  WHERE interaction_id=$1 AND tenant_id=$2 AND app_id=$3 AND store_id=$4 AND access_hash=$5`,[
  interactionId,tenantId,appId,storeId,accessHash
 ])
 const row=result.rows[0]
 if(!row||row.acceptance_minutes===null)return {enabled:false,minutes:null,deadlineAt:null,expired:false}
 const minutes=Number(row.acceptance_minutes)
 const deadlineMs=new Date(row.started_at).getTime()+minutes*60000
 const validDecision=Array.isArray(messages)&&messages.some(message=>{
  if(message?.direction!=='OUTBOUND'||typeof message.text!=='string')return false
  const content=message.text.toLocaleLowerCase('es-PE').trim().replace(/[.!]+$/,'').trim()
  const decision=['aceptar','acepto','aceptado','aceptada','rechazar','rechazado','rechazada'].includes(content)
  const time=new Date(message.createdAt).getTime()
  return decision&&Number.isFinite(time)&&time<=deadlineMs
 })
 return {enabled:true,minutes,deadlineAt:new Date(deadlineMs).toISOString(),
  expired:!validDecision&&at.getTime()>=deadlineMs}
}
