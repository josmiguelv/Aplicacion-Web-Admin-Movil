// Temporary, read-only production diagnosis: no credentials, names or customer data logged.
import pg from 'pg'
const ids=['0221b719-195a-45f9-a54a-08e4ef56625c','351f799f-2f7b-4a68-85aa-1811fb47d787']
const appId='com.integrab2g.pollosb3'
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000})
await client.connect()
try{
 await client.query('BEGIN READ ONLY')
 await client.query("SET LOCAL statement_timeout='10s'")
 const catalog=await client.query(`SELECT p.tenant_id,p.revision,p.payload,a.enabled AS app_enabled,t.active AS tenant_active
 FROM published_catalogs p
 JOIN mobile_apps a ON a.app_id=p.app_id AND a.tenant_id=p.tenant_id
 JOIN tenants t ON t.id=p.tenant_id WHERE p.app_id=$1`,[appId])
 for(const id of ids){
  const published=catalog.rows[0]?.payload?.stores?.find(s=>s.id===id)
  const row=await client.query('SELECT id,tenant_id,active,delivery_enabled,pickup_enabled,consult_order_availability FROM stores WHERE id=$1',[id])
  const current=row.rows[0]
  const binding=await client.query(`SELECT COUNT(*)::int AS count FROM integration_bindings b JOIN tenant_integrations i ON i.id=b.integration_id
   WHERE b.store_id=$1 AND b.app_id=$2 AND b.purpose='ORDER_REQUEST' AND b.authorization_confirmed_at IS NOT NULL AND i.suspended=false`,[id,appId])
  console.log('AVAILABILITY_DIAG',JSON.stringify({
   storeId:id,catalogExists:catalog.rowCount>0,catalogRevision:catalog.rows[0]?.revision??null,
   appEnabled:catalog.rows[0]?.app_enabled??null,tenantActive:catalog.rows[0]?.tenant_active??null,
   publishedFound:Boolean(published),publishedActive:published?.active??null,
   publishedAvailable:published?.consultOrderAvailability??null,
   rowFound:Boolean(current),sameTenant:current?current.tenant_id===catalog.rows[0]?.tenant_id:null,
   liveActive:current?.active??null,liveDelivery:current?.delivery_enabled??null,
   livePickup:current?.pickup_enabled??null,liveConsult:current?.consult_order_availability??null,
   authorizedBindings:binding.rows[0]?.count??0
  }))
 }
 await client.query('ROLLBACK')
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
finally{await client.end()}
