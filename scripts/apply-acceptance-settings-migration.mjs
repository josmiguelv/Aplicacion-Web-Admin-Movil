// Applies only migration 025 to the existing Integrador PostgreSQL 17 database.
// Atomic and idempotent; no schema reset or historical file replacement.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import pg from 'pg'
const name='025-tenant-order-acceptance-settings.sql'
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
  if(history.rows[0].sha256.trim()!==sha)throw Error('Migration 025 SHA mismatch')
  await client.query('COMMIT')
  console.log('Acceptance settings migration 025: already verified')
 }else{
  const baseline=await client.query("SELECT count(*)::int AS n FROM admin_schema_migrations WHERE filename='BASELINE-schema.sql' OR filename LIKE '024-%'")
  if(baseline.rows[0].n<2)throw Error('Existing Integrador migration ledger is incomplete')
  await client.query(sql)
  await client.query('INSERT INTO admin_schema_migrations(filename,sha256) VALUES($1,$2)',[name,sha])
  await client.query('COMMIT')
  console.log('Acceptance settings migration 025: applied')
 }
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
finally{await client.end()}
