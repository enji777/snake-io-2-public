import {PASSWORD_KDF} from '../password-kdf.mjs';

const MAX_MS=253_402_300_799_999;
const HISTORY_LIMIT=20;
const known=Object.hasOwn;
const whole=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const when=v=>whole(v,0,MAX_MS);
const hex=(v,n)=>typeof v==='string'&&v.length===n&&!/[^a-f0-9]/.test(v);
const unavailable=()=>Error('account_export_unavailable');
const positive=v=>whole(v,1,Number.MAX_SAFE_INTEGER);
const int8=(value,min,max=Number.MAX_SAFE_INTEGER)=>{
 if(typeof value!=='string'||value.length>16||/[^0-9]/.test(value)||!/^(0|[1-9][0-9]*)$/.test(value))return null;
 const n=Number(value);
 return whole(n,min,max)?n:null;
};
const exact=(row,keys)=>row!==null&&typeof row==='object'&&!Array.isArray(row)&&
 Object.keys(row).length===keys.length&&keys.every(k=>known(row,k));

const basis=`
 FROM snake_lab.login_session s
 JOIN snake_lab.account_profile a ON a.id=s.account_id
 WHERE s.digest=$1::text AND a.id=$2::bigint
 AND s.expires_at>$3::bigint
 AND s.expires_at>floor(extract(epoch FROM statement_timestamp())*1000)::bigint`;
const credentialSql=`
 SELECT a.id::text AS id,a.salt,a.verifier,a.password_kdf,a.auth_epoch::text AS auth_epoch,
        s.digest AS session_digest,s.expires_at::text AS expires_at`+basis;

// The proof and all own-only output read from one fresh PostgreSQL statement
// snapshot. Stored IDs only select/order rows; no match/seat ID, credentials,
// pending result, receipt payload, or another account leaves this query.
const snapshotSql=`WITH proven AS MATERIALIZED (
 SELECT a.id,a.name,a.equipped`+basis+`
 AND s.expires_at=$4::bigint AND a.auth_epoch=$5::bigint
 AND a.salt=$6::text AND a.verifier=$7::text
 AND a.password_kdf IS NOT DISTINCT FROM $8::text
)
SELECT proven.id::text AS id,proven.name,p.balance,proven.equipped,
       coalesce((SELECT json_agg(i.item ORDER BY i.item COLLATE "C")
         FROM (SELECT item FROM snake_lab.owned_cosmetic WHERE account_id=proven.id
               ORDER BY item COLLATE "C" LIMIT 65) i),'[]'::json) AS inventory,
       coalesce((SELECT json_agg(json_build_object(
           'time',(extract(epoch FROM recent.recorded_at)*1000)::bigint,
           'arena',recent.arena,'cause',recent.cause,'players',recent.players,
           'rank',recent.rank,'score',recent.score,'coins',recent.coins)
          ORDER BY recent.recorded_at DESC,recent.match_id COLLATE "C" DESC)
         FROM (
          SELECT m.recorded_at,m.match_id,m.arena,r.payload::jsonb->>'cause' AS cause,
                 jsonb_array_length(r.payload::jsonb->'ranking') AS players,
                 m.rank::int,m.score::int,m.coins
          FROM snake_lab.match_history m JOIN snake_lab.match_receipts r USING(match_id)
          WHERE m.player_id=proven.id AND r.settled_at IS NOT NULL
          ORDER BY m.recorded_at DESC,m.match_id COLLATE "C" DESC LIMIT 20
         ) recent),'[]'::json) AS history
FROM proven JOIN snake_lab.players p ON p.id=proven.id`;

const credentials=['id','salt','verifier','password_kdf','auth_epoch','session_digest','expires_at'];
const resultColumns=['id','name','balance','equipped','inventory','history'];
const matchColumns=['time','arena','cause','players','rank','score','coins'];

/**
 * Owned test PostgreSQL only. Supplies private storage hooks, not an HTTP
 * route, auth gate or KDF implementation. Callers must do their usual account
 * admission and verify the password before consuming the exact returned
 * credential object. All captured password material stays server-side.
 */
export function makeOwnedNativeExportStore(pool,{now=Date.now}={}){
 if(typeof pool?.query!=='function'||typeof now!=='function')throw unavailable();
 const issued=new WeakSet();
 async function one(sql,bind,keys){
  try{
   const result=await pool.query(sql,bind);
   if(!Array.isArray(result?.rows)||result.rowCount!==result.rows.length||result.rows.length>1)throw unavailable();
   const row=result.rows[0];
   if(row!==undefined&&!exact(row,keys))throw unavailable();
   return row??null;
  }catch{throw unavailable();}
 }

 async function loadCredential(sessionDigest,accountId){
  if(!hex(sessionDigest,64)||!positive(accountId))return null;
  const started=now();
  if(!when(started))throw unavailable();
  const raw=await one(credentialSql,[sessionDigest,String(accountId),String(started)],credentials);
  if(!raw)return null;
  const id=int8(raw.id,1),auth_epoch=int8(raw.auth_epoch,0),expires_at=int8(raw.expires_at,0,MAX_MS);
  const completed=now();
  if(!when(completed)||completed<started)throw unavailable();
  if(id!==accountId||raw.session_digest!==sessionDigest||auth_epoch===null||expires_at===null||
     !hex(raw.salt,32)||!hex(raw.verifier,128)||
     !(raw.password_kdf===null||raw.password_kdf===PASSWORD_KDF))throw unavailable();
  if(expires_at<=completed)return null;
  const credential=Object.freeze({id,salt:raw.salt,verifier:raw.verifier,password_kdf:raw.password_kdf,
   auth_epoch,session_digest:sessionDigest,expires_at});
  issued.add(credential);
  return credential;
 }

 async function readVerifiedSnapshot(sessionDigest,credential){
  if(!hex(sessionDigest,64)||!issued.has(credential)||credential.session_digest!==sessionDigest)return null;
  issued.delete(credential); // Never replay a completed or uncertain final read from this KDF attempt.
  const started=now();
  if(!when(started))throw unavailable();
  if(credential.expires_at<=started)return null;
  const owner=String(credential.id);
  const row=await one(snapshotSql,[sessionDigest,owner,String(started),
   String(credential.expires_at),String(credential.auth_epoch),credential.salt,credential.verifier,
   credential.password_kdf],resultColumns);
  if(!row)return null;
  const asOf=now();
  if(!when(asOf)||asOf<started)throw unavailable();
  if(credential.expires_at<=asOf)return null;
  if(row.id!==owner||!Array.isArray(row.inventory)||row.inventory.length>64||
     !Array.isArray(row.history)||row.history.length>HISTORY_LIMIT||
     !row.history.every(item=>exact(item,matchColumns)))throw unavailable();
  const inventory=Object.freeze(row.inventory.map(item=>Object.freeze({owner,item})));
  const rows=Object.freeze(row.history.map(({time,arena,cause,players,rank,score,coins})=>
   Object.freeze({owner,time,arena,cause,players,rank,score,coins})));
  const profile=Object.freeze({owner,name:row.name,balance:row.balance,equipped:row.equipped});
  return Object.freeze({owner,asOf,profile,inventory,
   history:Object.freeze({coverage:'recent',limit:HISTORY_LIMIT,rows})});
 }
 return Object.freeze({loadCredential,readVerifiedSnapshot});
}
