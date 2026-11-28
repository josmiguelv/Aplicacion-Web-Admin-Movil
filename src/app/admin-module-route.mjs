export const ADMIN_AREAS=Object.freeze(['overview','local','stores','reservations','products','vacancies','promotions','payments','settings','commercial-notifications','publish','surveys'])
export const ADMIN_STORE_FOCUSES=Object.freeze(['details','hours','delivery','pickup'])
const KEYS=['imTenant','imArea','imStore','imFocus','imTrail']
const validArea=area=>ADMIN_AREAS.includes(area)
const validFocus=focus=>ADMIN_STORE_FOCUSES.includes(focus)
export function readAdminModuleRoute(search,tenantId){
 const q=new URLSearchParams(search)
 const requestedTenant=q.get('imTenant')
 if(!requestedTenant||requestedTenant!==tenantId)return null
 const area=q.get('imArea')
 if(!validArea(area))return null
 const storeId=q.get('imStore')||''
 if(area==='local'&&!storeId)return null
 const focus=q.get('imFocus')
 const trail=(q.get('imTrail')||'').split(',').filter(validArea).slice(-30)
 return {tenantId,area,storeId,focus:validFocus(focus)?focus:'details',trail}
}
export function writeAdminModuleRoute(search,{tenantId,area,storeId='',focus='details',trail=[]}){
 if(!tenantId||!validArea(area))throw new Error('Ruta administrativa inválida')
 const q=new URLSearchParams(search)
 for(const key of KEYS)q.delete(key)
 if(area!=='overview'||storeId||trail.length){
  q.set('imTenant',tenantId)
  q.set('imArea',area)
  if(storeId)q.set('imStore',storeId)
  if(validFocus(focus))q.set('imFocus',focus)
  if(trail.length)q.set('imTrail',trail.filter(validArea).slice(-30).join(','))
 }
 const query=q.toString()
 return query?'?'+query:''
}
export function parentAdminModuleRoute(route){
 const trail=Array.isArray(route.trail)?route.trail:[]
 const area=trail.length?trail[trail.length-1]:'overview'
 return {...route,area:validArea(area)?area:'overview',storeId:area==='overview'?'':route.storeId,trail:trail.slice(0,-1)}
}
