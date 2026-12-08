import {DatabaseSync} from 'node:sqlite';
import {canonicalFinal} from '../match-final.mjs';
const date=ms=>{if(!Number.isSafeInteger(ms)||ms<0)throw new Error('invalid_source_time');return new Date(ms);};
const finished=(row,fallback)=>date(JSON.parse(row.payload).finishedAt??fallback);
const keyOf=(id,match)=>id+':'+match;
const escLedgerPrefix='match:';
const lifecycleName='match_lifecycle_v1';
const lifecycleColumns=[
 ['match_id','TEXT',1,1],['owner','TEXT',1,0],['start_payload','TEXT',1,0],
 ['state','TEXT',1,0],['started_at','INTEGER',1,0],['finish_payload','TEXT',0,0],
 ['abort_reason','TEXT',0,0],
];

function assertNoOpenLifecycle(db){
 const schemaObjects=db.prepare('SELECT type FROM main.sqlite_schema WHERE name=? COLLATE NOCASE');
 const objects=schemaObjects.all(lifecycleName);
 if(objects.length===0){
  if(schemaObjects.get('match_lifecycle_members_v1'))throw new Error('source_lifecycle_schema_invalid');
  return false; // Real pre-lifecycle archive.
 }
 const layout=db.prepare(`SELECT type,strict,wr FROM pragma_table_list
   WHERE schema='main' AND name=? COLLATE NOCASE`).get(lifecycleName);
 if(objects.length!==1||objects[0].type!=='table'||layout?.type!=='table'||layout.strict!==1||layout.wr!==0)
  throw new Error('source_lifecycle_schema_invalid');
 const columns=new Map(db.prepare(`SELECT name,type,"notnull" AS required,pk,hidden
   FROM pragma_table_xinfo(?, 'main')`).all(lifecycleName).map(column=>[column.name,column]));
 if(lifecycleColumns.some(([name,type,required,pk])=>{
  const column=columns.get(name);
  return !column||column.type!==type||column.required!==required||column.pk!==pk||column.hidden!==0;
 }))throw new Error('source_lifecycle_schema_invalid');
 if(db.prepare("SELECT 1 FROM main.match_lifecycle_v1 WHERE state COLLATE BINARY='started' LIMIT 1").get())
  throw new Error('source_matches_in_progress');
 if(db.prepare("SELECT 1 FROM main.match_lifecycle_v1 WHERE state COLLATE BINARY NOT IN ('final','aborted') LIMIT 1").get())
  throw new Error('source_lifecycle_schema_invalid');
 return true;
}

function assertLifecycleReceiptAgreement(db){
 // A durable final and its receipt are written atomically. Settlement moves
 // the receipt from outbox to finals atomically, retaining its exact bytes.
 // Legacy receipts with no lifecycle row are not subject to this check.
 const conflict=db.prepare(`WITH receipt_rows AS (
   SELECT id,payload FROM main.match_finals
   UNION ALL
   SELECT id,payload FROM main.match_outbox
 ), receipt_counts AS (
   SELECT id COLLATE BINARY AS id, count(*) AS total,
    min(CAST(payload AS BLOB)) AS payload_bytes
   FROM receipt_rows GROUP BY id COLLATE BINARY
 )
 SELECT 1
 FROM main.match_lifecycle_v1 AS l LEFT JOIN receipt_counts AS r
  ON l.match_id COLLATE BINARY=r.id
 WHERE (l.state COLLATE BINARY='final'
   AND (r.total IS NOT 1 OR l.finish_payload IS NULL OR CAST(l.finish_payload AS BLOB) IS NOT r.payload_bytes))
    OR (l.state COLLATE BINARY='aborted' AND r.total IS NOT NULL)
 LIMIT 1`).get();
 if(conflict)throw new Error('source_lifecycle_receipt_conflict');
}

function readSQLiteSnapshot(snapshotPath){
 const db=new DatabaseSync(snapshotPath,{readOnly:true});
 let src;
 try{
  db.exec('PRAGMA trusted_schema=OFF; BEGIN');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw new Error('source_integrity');
  const hasLifecycle=assertNoOpenLifecycle(db);
  const get=table=>{
   const rows=db.prepare('SELECT * FROM '+table+' LIMIT 10001').all();
   if(rows.length>10000)throw new Error('local_snapshot_limit');
   return rows;
  };
  src={accounts:get('accounts'),cosmetics:get('cosmetics'),ledger:get('ledger'),finals:get('match_finals'),pending:get('match_outbox')};
  if(hasLifecycle)assertLifecycleReceiptAgreement(db);
  db.exec('COMMIT');
 }finally{db.close();}
 const sums=new Map(src.accounts.map(a=>[a.id,0]));
 const finals=new Map(src.finals.map(r=>[r.id,r]));
 const expectedMatch=new Map();
 const pendingIds=new Set(src.pending.map(r=>r.id));
 for(const r of [...src.finals,...src.pending]){
  const body=JSON.parse(r.payload);
  if(canonicalFinal({matchId:r.id,...body})!==r.payload)throw new Error('source_payload_conflict');
  for(const a of body.awards){
   if(!sums.has(a.userId))throw new Error('source_account_missing');
   if(finals.get(r.id)===r)expectedMatch.set(keyOf(a.userId,r.id),a);
  }
  if(pendingIds.has(r.id)&&finals.has(r.id))throw new Error('source_final_already_pending');
 }
 for(const l of src.ledger){
  if(!sums.has(l.account_id)||!Number.isSafeInteger(l.delta))throw new Error('source_ledger_invalid');
  sums.set(l.account_id,sums.get(l.account_id)+l.delta);
 }
 let high=0;
 for(const a of src.accounts){
  if(!Number.isSafeInteger(a.id)||a.id<1||sums.get(a.id)!==a.balance)throw new Error('source_balance_mismatch');
  high=Math.max(high,a.id);
 }
 if(!Number.isSafeInteger(high+1))throw new Error('source_id_limit');
 const matched=new Set();
 const inserts=src.ledger.map(l=>{
  const id=l.action_key.startsWith(escLedgerPrefix)?l.action_key.slice(escLedgerPrefix.length):null;
  if(!id||!finals.has(id))return {l};
  const key=keyOf(l.account_id,id),award=expectedMatch.get(key);
  if(!award||award.coins!==l.delta||l.item!==null)throw new Error('source_reward_mismatch');
  matched.add(key);return {l,id,award};
 });
 if(matched.size!==expectedMatch.size)throw new Error('source_reward_missing');
 return {src,finals,inserts,high};
}

function totals(src){
 return {accounts:src.accounts.length,cosmetics:src.cosmetics.length,ledger:src.ledger.length,
   finals:src.finals.length,pending:src.pending.length,sessionsImported:0};
}

// Aggregate preview for a verified private copy. Calls the exact same
// source checks as the importer, but never opens a PostgreSQL connection.
export function inspectSQLiteSnapshot(snapshotPath){
 return totals(readSQLiteSnapshot(snapshotPath).src);
}

// Accept a consistent local SQLite snapshot, not an active source installation.
// The lifecycle guard validates the selected snapshot, not whether the original
// owner has stopped admitting matches or whether any queued settlement is due.
// Called with a connected local PG owner client on an empty, quiescent lab schema.
export async function migrateSQLiteSnapshot(snapshotPath,pg){
 const check=(await pg.query('SELECT inet_server_addr()::text AS address')).rows[0];
 if(!['127.0.0.1/32','127.0.0.1','::1/128','::1'].includes(check.address))throw new Error('loopback_only');
 const {src,finals,inserts,high}=readSQLiteSnapshot(snapshotPath);
 await pg.query('BEGIN');
 try{
  await pg.query(`LOCK TABLE snake_lab.players,snake_lab.account_profile,snake_lab.login_session,
    snake_lab.owned_cosmetic,snake_lab.account_event,snake_lab.match_receipts,snake_lab.match_ledger,snake_lab.match_outcome IN ACCESS EXCLUSIVE MODE`);
  if((await pg.query('SELECT EXISTS(SELECT 1 FROM snake_lab.players UNION ALL SELECT 1 FROM snake_lab.match_receipts) AS has_data')).rows[0].has_data)
   throw new Error('destination_must_be_empty');
  for(const a of src.accounts){
   await pg.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,$2)',[a.id,a.balance]);
   await pg.query('INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,password_kdf,equipped,created_at,auth_epoch) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [a.id,a.name,a.name_key,a.salt,a.verifier,a.password_kdf??null,a.equipped,a.created_at,a.auth_epoch??0]);
  }
  for(const c of src.cosmetics)
   await pg.query('INSERT INTO snake_lab.owned_cosmetic(account_id,item) VALUES($1,$2)',[c.account_id,c.item]);
  for(const m of src.finals){
   const at=date(m.time);
   await pg.query('INSERT INTO snake_lab.match_receipts(match_id,payload,recorded_at,finish_at,retry_at,settled_at) VALUES($1,$2,$3,$4,$3,$3)',[m.id,m.payload,at,finished(m,m.time)]);
  }
  for(const m of src.pending)
   await pg.query('INSERT INTO snake_lab.match_receipts(match_id,payload,recorded_at,finish_at,retry_at,attempts) VALUES($1,$2,$3,$4,$5,$6)',
    [m.id,m.payload,date(m.recorded_at),finished(m,m.recorded_at),date(m.retry_at),m.attempts]);
  for(const {l,id,award} of inserts){
   if(id)await pg.query(`INSERT INTO snake_lab.match_ledger(player_id,match_id,coins,seat,earned_day) VALUES($1,$2,$3,$4,($5::timestamptz AT TIME ZONE 'UTC')::date)`,
     [l.account_id,id,l.delta,award.seat??null,finished(finals.get(id),finals.get(id).time)]);
   else await pg.query('INSERT INTO snake_lab.account_event(account_id,event_key,delta,item,time_ms) VALUES($1,$2,$3,$4,$5)',
     [l.account_id,l.action_key,l.delta,l.item,l.time]);
  }
  // RESTART is transactional; do not make a non-rollbackable setval call.
  await pg.query('ALTER SEQUENCE snake_lab.account_ids RESTART WITH '+(high+1));
  await pg.query('COMMIT');
 }catch(error){await pg.query('ROLLBACK');throw error;}
 return totals(src);
}
