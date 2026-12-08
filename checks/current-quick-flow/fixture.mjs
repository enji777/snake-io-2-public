import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';

if(process.argv[2]!=='enabled')throw Error('explicit_fixture_mode_required');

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
const ownerPassword=hex(),runtimePassword=hex();
const role='NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
let db,embedded,lab,started=false,lost=false,closing,auditStarted=false;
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
  '-subj','/CN=Disposable QA02 browser quick fixture','-addext','subjectAltName=IP:127.0.0.1',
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
 await db.query("CREATE ROLE snake_runtime LOGIN "+role+" PASSWORD '"+runtimePassword+"';");
 await apply(['runtime-grants.sql','lifecycle-v1.sql']);
 lab=await openOwnedPostgresStagingLab({owned:{root,postmaster:embedded.process,port:pgPort,database,password:runtimePassword},
  codeHash:digest(secret),publicOrigin:origin,tls:{key,cert},roundOptions:{seconds:4.25,countdown:.55},onAuthorityLost:()=>{lost=true;},
  });
 lab.listen(port,host);await once(lab,'listening');
 process.stdin.once('data',()=>{
  auditStarted=true;process.stdin.pause();
  void (async()=>{
   try{
    if(lost)throw Error('owned_fixture_authority_lost');
    {
     const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT count(*)::int FROM snake_lab.match_ledger) AS ledger,
       (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
       (SELECT count(*)::int FROM snake_lab.match_outcome) AS outcomes,
       (SELECT count(*)::int FROM snake_lab.match_lifecycle_v1) AS lifecycle,
       (SELECT count(*)::int FROM snake_lab.account_event WHERE event_key='starter' AND delta=100) AS starter_events,
       (SELECT count(*)::int FROM snake_lab.account_event WHERE event_key<>'starter' OR delta<>100) AS other_account_events`);
     console.log(JSON.stringify(result));
    }
   }finally{await cleanup();}
  })().catch(error=>{console.error(error.code??'fixture_audit_failed');process.exitCode=1;});
 });
 process.stdin.once('end',()=>{if(!auditStarted)void cleanup().catch(()=>{process.exitCode=1;});});
 // This pipe is read only by the fixture runner; do not print its contents.
 console.log(JSON.stringify({origin,accessCode:secret}));
}catch(error){await cleanup();console.error(error.code??error.message);process.exitCode=1;}
