import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const protocol='snake-lab-migration-rehearsal-v1';
const tables=Object.freeze(['players','account_profile','login_session','owned_cosmetic','account_event',
 'match_receipts','match_ledger','match_outcome']);
// Account/ledger source limits are 10,000 rows. The extra row detects
// unexpected target growth; do not make a loose or partial equality claim.
const cap=10_000;
const hash=()=>createHash('sha256');
const digest=text=>hash().update(text).digest('hex');
const isSha=value=>typeof value==='string'&&value.length===64&&!/[^0-9a-f]/.test(value);
export async function reconciliationCodeHash(){
 const h=hash();
 for(const path of ['../migrate-local.mjs','../schema.sql','../account-schema.sql','../../match-final.mjs','../../economy-policy.mjs']){
  const content=await readFile(new URL(path,import.meta.url));
  h.update(JSON.stringify([path,content.length])).update(content);
 }
 return h.digest('hex');
}
function validOwner(value){
 return exactKeys(value,['host','port','directory','database'])&&value.host==='127.0.0.1'&&Number.isInteger(value.port)&&value.port>=1&&value.port<=65535&&
  typeof value.directory==='string'&&value.directory.startsWith('/')&&value.directory.length>1&&
  typeof value.database==='string'&&value.database.length>0&&value.database.length<=63;
}
function exactKeys(obj,keys){
 return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(key=>Object.hasOwn(obj,key));
}
function validReference(ref){
 return exactKeys(ref,['protocol','sourceSha256','codeSha256','owner','fingerprints'])&&ref.protocol===protocol&&
  isSha(ref.sourceSha256)&&isSha(ref.codeSha256)&&validOwner(ref.owner)&&
  exactKeys(ref.fingerprints,[...tables,'account_ids'])&&Object.values(ref.fingerprints).every(isSha);
}

async function observe(client,owner){
 if(!validOwner(owner))throw Error('reconcile_invalid_owner');
 // Require the pinned driver's idle transaction-status signal. Calling BEGIN
 // inside another transaction can be a no-op and our ROLLBACK could undo it.
 if(client.getTransactionStatus?.()!=='I')throw Error('reconcile_client_not_idle');
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  const {rows:[actual]}=await client.query(`SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,
    current_setting('data_directory') AS directory,current_database() AS database,
    current_setting('server_version_num') AS version,current_setting('unix_socket_directories') AS sockets,
    current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only`);
  if(!actual||actual.host!==owner.host||actual.port!==owner.port||actual.directory!==owner.directory||
    actual.database!==owner.database||actual.version!=='170012'||actual.sockets!==''||
    actual.isolation!=='repeatable read'||actual.read_only!=='on')throw Error('reconcile_target_identity');
  // Normalize textual timestamps without touching any persisted settings.
  await client.query("SELECT set_config('TimeZone','UTC',true)");
  const fingerprints={};
  for(const name of tables){
   const {rows}=await client.query(`SELECT to_jsonb(t)::text AS row_text FROM snake_lab.${name} AS t
      ORDER BY to_jsonb(t)::text COLLATE "C" LIMIT ${cap+1}`);
   if(rows.length>cap)throw Error('reconcile_observation_limit');
   const h=hash();
   for(const {row_text} of rows){
    if(typeof row_text!=='string')throw Error('reconcile_observation_shape');
    h.update(JSON.stringify(row_text)).update('\n');
   }
   fingerprints[name]=h.digest('hex');
  }
  const {rows:[seq]}=await client.query('SELECT last_value::text,is_called FROM snake_lab.account_ids');
  if(typeof seq?.last_value!=='string'||typeof seq.is_called!=='boolean')throw Error('reconcile_observation_shape');
  fingerprints.account_ids=digest(JSON.stringify([seq.last_value,seq.is_called]));
  return fingerprints;
 }finally{await client.query('ROLLBACK');}
}

// Capture immediately after a known successful migration on a disposable
// quiescent reference; sourceSha256 must be verified independently.
export async function captureMigrationReference(client,{owner,sourceSha256}){
 if(!isSha(sourceSha256))throw Error('reconcile_invalid_source_hash');
 const codeSha256=await reconciliationCodeHash();
 const fingerprints=await observe(client,owner);
 return {protocol,sourceSha256,codeSha256,owner:{...owner},fingerprints};
}

// The trusted reference and target preflight identity are caller-provided.
// There is intentionally no connection, retry, or promotion API.
export async function reconcileMigrationTarget(client,{owner,sourceSha256,reference}={}){
 const codeSha256=await reconciliationCodeHash().catch(()=>null);
 if(!validReference(reference)||!isSha(sourceSha256)||
  reference.sourceSha256!==sourceSha256||reference.codeSha256!==codeSha256)
  return {status:'unresolved',reason:'reference_provenance_mismatch'};
 // A distinct selected native data directory is required. A second connection
 // to the reference's own cluster cannot independently verify the target.
 if(!validOwner(owner)||reference.owner.directory===owner.directory)
  return {status:'unresolved',reason:'target_not_independent'};
 try{
  const actual=await observe(client,owner);
  const mismatch=Object.keys(actual).filter(name=>actual[name]!==reference.fingerprints[name]);
  return mismatch.length?{status:'unresolved',reason:'state_mismatch',sections:mismatch}:{status:'matches_reference'};
 }catch{
  // SQL messages might include data. Keep outward errors coarse and nonactioning.
  return {status:'unresolved',reason:'observation_failed'};
 }
}
