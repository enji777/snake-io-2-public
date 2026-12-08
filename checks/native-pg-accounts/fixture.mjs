import {createInterface} from 'node:readline';
import {randomBytes,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';

const requirePg=createRequire(new URL('../../accounts/postgres-lab/package.json',import.meta.url));
const {Client}=requirePg('pg');
const {default:EmbeddedPostgres}=await import(new URL('../../accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js',import.meta.url));
const host='127.0.0.1';
const hex=()=>randomBytes(24).toString('hex');
const reserve=async()=>{
 const socket=createServer().listen(0,host);
 await once(socket,'listening');const port=socket.address().port;
 await new Promise((ok,no)=>socket.close(error=>error?no(error):ok()));return port;
};
const root=await mkdtemp(join(tmpdir(),'snake-stage-pg-owned-'));
const secret=hex(),database='snake_lab_owned_'+randomBytes(6).toString('hex');
const ownerPassword=hex(),runtimePassword=hex(),recoveryPassword=hex(),ownerIncarnation=randomUUID();
const role='NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
let db,embedded,lab,started=false,lost=false,closing;
const cleanup=()=>closing??=(async()=>{
 try{if(lab)await lab.stop();}
 finally{
  try{if(db)await db.end();}
  finally{
   // Keep the fixture directory if its server cannot be proven stopped.
   if(started)await embedded.stop();
   await rm(root,{force:true,recursive:true});
  }
 }
})();
process.once('SIGTERM',()=>{process.stdin.pause();void cleanup().catch(()=>{process.exitCode=1;});});
try{
 const certs=join(root,'tls');await mkdir(certs,{mode:0o700});
 const keyPath=join(certs,'key.pem'),certPath=join(certs,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Disposable account browser fixture','-addext','subjectAltName=IP:127.0.0.1',
  '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 const port=await reserve(),pgPort=await reserve(),origin='https://'+host+':'+port;
 embedded=new EmbeddedPostgres({databaseDir:join(root,'db'),user:'snakeqa',password:ownerPassword,port:pgPort,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses='+host,'-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],onLog:()=>{}});
 await embedded.initialise();await embedded.start();started=true;
 await embedded.createDatabase(database);
 db=new Client({user:'snakeqa',password:ownerPassword,port:pgPort,database,host,ssl:false,
  connectionTimeoutMillis:3000,statement_timeout:5000});
 await db.connect();
 const apply=async files=>{
  for(const name of files)await db.query(await readFile(new URL('../../accounts/postgres-lab/'+name,import.meta.url),'utf8'));
 };
 await apply(['schema.sql','account-schema.sql']);
 await db.query("CREATE ROLE snake_runtime LOGIN "+role+" PASSWORD '"+runtimePassword+"'; "+
  "CREATE ROLE snake_recovery_runtime NOLOGIN "+role+"; CREATE ROLE snake_recovery_owner NOLOGIN "+role+";");
 await apply(['runtime-grants.sql','lifecycle-v1.sql','password-kdf-v1.sql','session-epoch-v1.sql','recovery-v1.sql']);
 await db.query("CREATE ROLE snake_recovery_fixture LOGIN "+role+" PASSWORD '"+recoveryPassword+"'; "+
  "GRANT snake_recovery_runtime TO snake_recovery_fixture;");
 await db.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[ownerIncarnation]);
 const enabled=process.argv[2]==='enabled';
 const earning=process.argv[2]==='public-earning';
 const history=process.argv[2]==='public-history';
 const disabled=process.argv[2]==='disabled',publicProfile=process.argv[2]==='public-profile'||earning||history;
 if(!enabled&&!disabled&&!publicProfile)throw Error('explicit_fixture_mode_required');
 if(publicProfile){await apply(['account-economy-fence-v1.sql']);
  await db.query("UPDATE snake_lab.account_economy_config_v1 SET profile='public-v1'");}
 lab=await openOwnedPostgresStagingLab({owned:{root,postmaster:embedded.process,port:pgPort,database,password:runtimePassword},
  codeHash:digest(secret),publicOrigin:origin,tls:{key,cert},roundOptions:{seconds:(earning||history)?2.8:12,countdown:.5},onAuthorityLost:()=>{lost=true;},
  ...(publicProfile?{accountEconomyProfile:'public-v1'}:{}),
  ...(enabled?{accountRecovery:{ownerIncarnation,password:recoveryPassword,ownerPassword},accountExport:true,sessionRevocation:true}:{})});
 lab.listen(port,host);await once(lab,'listening');
 if(earning){
  const firstDay=Date.now();
  if(firstDay%86_400_000>86_280_000)throw Error('owned_fixture_too_close_to_real_utc_boundary');
  const currentTime=Date.now, input=createInterface({input:process.stdin,crlfDelay:Infinity});
  let shifted=false,settled=false;
  console.log(JSON.stringify({origin,accessCode:secret}));
  try{
   for await(const line of input){
    if(line==='owned-next-utc-day'&&!shifted){
     const {rows:[result]}=await db.query(`SELECT count(*)::int AS outcomes,
      count(*) FILTER(WHERE reason='daily_cap' AND coins=0)::int AS cap FROM snake_lab.match_outcome`);
     if(result.outcomes!==6||result.cap!==1)throw Error('owned_fixture_incomplete_same_day');
     Date.now=()=>currentTime()+86_400_000;shifted=true;
     console.log(JSON.stringify({shifted:true,priorOutcomes:result.outcomes}));
    }else if(line==='done'){
     if(!shifted||lost)throw Error('owned_fixture_release_witness_incomplete');
     const {rows:[out]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
       (SELECT count(DISTINCT earned_day)::int FROM snake_lab.match_ledger) AS earned_days,
       (SELECT count(*)::int FROM snake_lab.match_outcome WHERE reason='daily_cap' AND coins=0) AS capped,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL) AS finals,
       (SELECT count(*)::int FROM snake_lab.owned_cosmetic WHERE item='mint') AS mint,
       (SELECT count(*)::int FROM snake_lab.account_event WHERE delta=-60 AND item='mint') AS purchase`);
     console.log(JSON.stringify(out));input.close();process.stdin.pause();settled=true;break;
    }else throw Error('owned_fixture_unknown_control');
   }
   if(!settled)throw Error('owned_fixture_no_audit');
  }finally{Date.now=currentTime;await cleanup();}
  process.exitCode=0;
 }else{
 let auditStarted=false;
 process.stdin.once('data',()=>{
  auditStarted=true;process.stdin.pause();
  void (async()=>{
   try{
    if(lost)throw Error('owned_fixture_authority_lost');
    if(enabled){
     const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT array_agg(auth_epoch::int ORDER BY id) FROM snake_lab.account_profile) AS epochs,
       (SELECT count(*)::int FROM snake_lab.account_recovery_codes_v1 WHERE used_at IS NOT NULL) AS used,
       (SELECT count(*)::int FROM snake_lab.account_recovery_codes_v1 WHERE used_at IS NULL) AS unused,
       (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL) AS finals`);
     console.log(JSON.stringify(result));
    }else if(history){
     const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY balance) FROM snake_lab.players) AS balances,
       (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
       (SELECT count(*)::int FROM snake_lab.match_outcome WHERE reason='daily_cap' AND coins=0) AS capped,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL) AS finals,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS pending,
       (SELECT count(DISTINCT player_id)::int FROM snake_lab.match_outcome) AS players_with_outcomes`);
     console.log(JSON.stringify(result));
    }else if(publicProfile){
     const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT array_agg(delta ORDER BY account_id) FROM snake_lab.account_event WHERE event_key='starter') AS starter,
       (SELECT count(*)::int FROM snake_lab.owned_cosmetic) AS skins`);
     console.log(JSON.stringify(result));
    }else console.log('{}');
   }finally{await cleanup();}
  })().catch(error=>{console.error(error.code??'fixture_audit_failed');process.exitCode=1;});
 });
 process.stdin.once('end',()=>{if(!auditStarted)void cleanup().catch(()=>{process.exitCode=1;});});
 // This pipe is read only by the fixture runner; do not print its contents.
 console.log(JSON.stringify({origin,accessCode:secret}));
 }
}catch(error){await cleanup();console.error(error.code??error.message);process.exitCode=1;}
