// Applies one reviewed additive migration to the existing Integrador PostgreSQL 17 database.
// Atomic and idempotent; no schema reset or historical file replacement.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import pg from 'pg'
const name=process.argv[2]||'025-tenant-order-acceptance-settings.sql'
if(!['025-tenant-order-acceptance-settings.sql','026-tenant-payment-auto-continue.sql','027-mobile-chat-images.sql','028-catalog-video-assets.sql','029-mobile-print-qa.sql'].includes(name))throw Error('Unexpected migration filename')
const raw=await readFile(new URL('../server/migrations/'+name,import.meta.url),'utf8')
const sha=createHash('sha256').update(raw).digest('hex')
const sql=raw.replace(/^\s*BEGIN;\s*$/gmi,'').replace(/^\s*COMMIT;\s*$/gmi,'')
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required')
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000})
await client.connect()
try{
 await client.query('BEGIN')
 await client.query("SET LOCAL lock_timeout='10s'")
 await client.query("SET LOCAL statement_timeout='30s'")
 await client.query('SELECT pg_advisory_xact_lock(634521,20261128)')
 const info=await client.query("SELECT current_setting('server_version_num')::int AS version,current_schema() AS schema")
 if(info.rows[0].version<170000||info.rows[0].version>=180000||info.rows[0].schema!=='public')throw Error('Unexpected database version or schema')
 const history=await client.query('SELECT filename,sha256 FROM admin_schema_migrations WHERE filename=$1',[name])
 if(history.rowCount){
  if(history.rows[0].sha256.trim()!==sha)throw Error('Migration SHA mismatch')
  await client.query('COMMIT')
  console.log('Integrador schema migration '+name+': already verified')
 }else{
  const prerequisite=name.startsWith('029-')?'028-catalog-video-assets.sql':
   name.startsWith('028-')?'027-mobile-chat-images.sql':
   name.startsWith('027-')?'026-tenant-payment-auto-continue.sql':
   name.startsWith('026-')?'025-tenant-order-acceptance-settings.sql':null
  const baseline=await client.query("SELECT count(*)::int AS n FROM admin_schema_migrations WHERE filename='BASELINE-schema.sql' OR filename LIKE '024-%' OR filename=$1",[prerequisite])
  if(baseline.rows[0].n<(prerequisite?3:2))throw Error('Existing Integrador migration ledger is incomplete')
  await client.query(sql)
  await client.query('INSERT INTO admin_schema_migrations(filename,sha256) VALUES($1,$2)',[name,sha])
  await client.query('COMMIT')
  console.log('Integrador schema migration '+name+': applied')
 }
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
finally{await client.end()}
