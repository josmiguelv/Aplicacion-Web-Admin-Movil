import test from 'node:test'
import assert from 'node:assert/strict'
import {readAdminModuleRoute,writeAdminModuleRoute,parentAdminModuleRoute} from './admin-module-route.mjs'

const tenantId='d8c0b0f4-0d77-49c6-bf88-8a5fb1b2c3d4'
const local='0221b719-195a-45f9-a54a-08e4ef56625c'
const initial={tenantId,area:'overview',storeId:'',focus:'details',trail:[]}
test('URL preserves same Integrador origin and routes each card with internal query state',()=>{
 const overview=writeAdminModuleRoute('?utm_source=admin',initial)
 assert.equal(overview,'?utm_source=admin')
 const selected={...initial,area:'local',storeId:local,trail:['overview']}
 const localQuery=writeAdminModuleRoute(overview,selected)
 assert.deepEqual(readAdminModuleRoute(localQuery,tenantId),selected)
 const product={...selected,area:'products',trail:['overview','local']}
 const productQuery=writeAdminModuleRoute(localQuery,product)
 assert.deepEqual(readAdminModuleRoute(productQuery,tenantId),product)
 assert.equal(new URL(productQuery,'https://integrador.integra-b2g.com/').origin,'https://integrador.integra-b2g.com')
 assert.equal(new URLSearchParams(productQuery.slice(1)).get('utm_source'),'admin')
})
test('Back button restores originating local card, then company overview',()=>{
 const leaf={...initial,area:'products',storeId:local,trail:['overview','local']}
 const localRoute=parentAdminModuleRoute(leaf)
 assert.equal(localRoute.area,'local')
 assert.equal(localRoute.storeId,local)
 assert.deepEqual(localRoute.trail,['overview'])
 const root=parentAdminModuleRoute(localRoute)
 assert.equal(root.area,'overview')
 assert.equal(root.storeId,'')
 assert.deepEqual(root.trail,[])
})
test('rejects other-company or malformed deep links and never trusts arbitrary module names',()=>{
 const query=writeAdminModuleRoute('',{...initial,area:'payments',storeId:local})
 assert.equal(readAdminModuleRoute(query,'another-tenant'),null)
 assert.equal(readAdminModuleRoute('?imTenant='+tenantId+'&imArea=javascript:evil',tenantId),null)
 assert.equal(readAdminModuleRoute('?imTenant='+tenantId+'&imArea=local',tenantId),null)
})
