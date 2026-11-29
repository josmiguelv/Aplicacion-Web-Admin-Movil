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
