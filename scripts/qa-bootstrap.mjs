// QA-only safe bootstrap for a dedicated, empty PostgreSQL service.
// Never use in production: explicit QA_DATABASE_BOOTSTRAP_ENABLED must be true.
import pg from 'pg'
import {spawnSync} from 'node:child_process'
if(process.env.QA_DATABASE_BOOTSTRAP_ENABLED!=='true'||
 process.env.B3_PRINT_ENABLED==='true'||
 process.env.B3_PRINT_TUVERSO_CERTIFIED==='true')
 throw Error('NO-GO: isolated QA bootstrap requires explicit QA gate and PRINT OFF')
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL missing')
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000})
await client.connect()
let state
try{
 const meta=await client.query(`SELECT current_database() AS db,
 to_regclass('public.admin_schema_migrations') AS ledger,
 to_regclass('public.mobile_print_deliveries') AS print_table,
 (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')) AS relations`)
 state=meta.rows[0]
 if(state.ledger){
  const check=await client.query(`SELECT count(*)::int AS n FROM admin_schema_migrations
   WHERE filename='029-mobile-print-qa.sql'`)
  if(!state.print_table||check.rows[0].n!==1)
   throw Error('NO-GO: QA database partially initialized; review manually')
  console.log('QA database already initialized, print migration verified; no writes')
 }else if(state.relations!==0||state.print_table){
  throw Error('NO-GO: non-empty database without migration ledger; refusing bootstrap')
 }
}finally{await client.end()}
if(state.ledger)process.exit(0)
const result=spawnSync(process.execPath,['scripts/bootstrap-empty-admin-db.mjs','--apply-empty'],{
 stdio:'inherit',env:{...process.env,ADMIN_DATABASE_BOOTSTRAP_CONFIRM:'INIT_EMPTY_ADMIN_DATABASE'},timeout:180000})
if(result.status!==0)throw Error('QA bootstrap failed: '+result.status)
