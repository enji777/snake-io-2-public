import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {takeOwnedTimingDiagnostics} from '../../online/server.mjs';
import {digest} from '../../staging/gate.mjs';

const mode=process.argv[2];
const durationProfiles=new Map([['owned-duration-smoke',30_000],['owned-duration-smoke-32',30_000],['owned-duration-steady-32',3_600_000],['owned-duration-steady-local',3_600_000],['owned-duration-soak-local',7_200_000]]);
const duration=durationProfiles.get(mode)??0;
if((process.argv.length!==3&&!(process.argv.length===4&&process.argv[3]==='owned-timing-trace'))||
 !duration&&!['owned-load-smoke','owned-load-128-calibration','owned-load-public-waves','owned-load-128-public-waves'].includes(mode))
 throw Error('explicit_fixture_mode_required');
const fullPublicWaves=mode==='owned-load-128-public-waves'||duration>30_000||mode==='owned-duration-smoke-32',timing=process.argv[3]==='owned-timing-trace';
const capacity=fullPublicWaves||mode==='owned-load-128-calibration';
const publicWaves=fullPublicWaves||mode==='owned-load-public-waves'||duration>0;
if((fullPublicWaves||duration)&&!timing)throw Error('owned_fixture_evidence_required');
if(publicWaves&&Date.now()%86_400_000>86_400_000-(duration?duration+600_000:fullPublicWaves?600_000:180_000))
 throw Error('owned_fixture_too_close_to_utc_midnight');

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
let timingTimer,timingIo,timingFailed=false;
let resourceTimer,resourceIo,resourceFailed=false;
const resourceClock=performance.now();
const eventLoop=duration?monitorEventLoopDelay({resolution:20}):null;
async function sampleResources(){
 const {rows:[q]}=await db.query(`SELECT
  (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS pending,
  (SELECT count(*)::int FROM snake_lab.match_lifecycle_v1 WHERE state='started') AS active`);
 const m=process.memoryUsage();
 const sample=[Math.floor(performance.now()-resourceClock),m.rss,m.heapUsed,m.external,m.arrayBuffers,
  Math.round(eventLoop.percentile(95)/1000),Math.round(eventLoop.percentile(99)/1000),q.pending,q.active];
 eventLoop.reset();
 await writeLine({kind:'resourceSample',sample});
}
const writeLine=async packet=>{
 if(!process.stdout.write(JSON.stringify(packet)+'\n'))await once(process.stdout,'drain');
};
async function flushTiming(final=false){
 let last, batch=[];
 do{
  last=takeOwnedTimingDiagnostics(lab);
  if(!last||batch.length>=64)throw Error('owned_timing_drain_failed');
  if(last.samples.length||last.dropped||final)batch.push(last);
  else break;
 }while(last.remaining>0);
 for(const page of batch)await writeLine({kind:'timingPage',page});
 if(final)await writeLine({kind:'timingEnd',lastProduced:last.lastProduced});
}
const cleanup=()=>closing??=(async()=>{
 clearInterval(timingTimer);clearInterval(resourceTimer);eventLoop?.disable();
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
  '-subj','/CN=Disposable timed load smoke fixture','-addext','subjectAltName=IP:127.0.0.1',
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
 if(publicWaves){
  await apply(['account-economy-fence-v1.sql']);
  await db.query("UPDATE snake_lab.account_economy_config_v1 SET profile='public-v1'");
 }
 lab=await openOwnedPostgresStagingLab({owned:{root,postmaster:embedded.process,port:pgPort,database,password:runtimePassword},
  codeHash:digest(secret),publicOrigin:origin,tls:{key,cert},
  ...(publicWaves?{accountEconomyProfile:'public-v1'}:{}),capacityFixture:capacity,timingFixture:timing,roundOptions:{seconds:capacity?11:3.75,countdown:capacity?1.5:.55},onAuthorityLost:()=>{lost=true;},
  });
 lab.listen(port,host);await once(lab,'listening');
 if(duration){
  eventLoop.enable();
  resourceTimer=setInterval(()=>{
   if(!resourceIo&&!resourceFailed)resourceIo=sampleResources().catch(()=>{resourceFailed=true;})
    .finally(()=>{resourceIo=null;});
  },5000);resourceTimer.unref();
 }
 if(timing){timingTimer=setInterval(()=>{
  if(!timingIo&&!timingFailed)timingIo=flushTiming().catch(()=>{timingFailed=true;})
   .finally(()=>{timingIo=null;});
 },800);timingTimer.unref();}
 process.stdin.once('data',()=>{
  auditStarted=true;process.stdin.pause();
  void (async()=>{
   try{
    clearInterval(timingTimer);clearInterval(resourceTimer);
    if(duration){await resourceIo;if(resourceFailed)throw Error('owned_resource_sample_failed');}
    if(timing){await timingIo;if(timingFailed)throw Error('owned_timing_output_failed');await flushTiming(true);}
    else if(takeOwnedTimingDiagnostics(lab)!==null)throw Error('unexpected_owned_timing_trace');
    if(lost)throw Error('owned_fixture_authority_lost');
    {
     const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL) AS finals,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS pending,
       (SELECT count(*)::int FROM snake_lab.match_outcome WHERE reason='paid' AND coins=10) AS outcomes,
       (SELECT array_agg(n ORDER BY n) FROM (SELECT count(*)::int AS n FROM snake_lab.match_ledger GROUP BY match_id) ledger_by_match) AS paid_per_match,
       (SELECT array_agg(n ORDER BY n) FROM (SELECT count(*)::int AS n FROM snake_lab.match_ledger GROUP BY player_id) ledger_by_player) AS paid_per_player`);
     if(publicWaves){
      const {rows:[publicAudit]}=await db.query(`SELECT
       (SELECT count(*)::int FROM snake_lab.match_outcome WHERE reason='daily_cap' AND coins=0) AS capped,
       (SELECT count(DISTINCT earned_day)::int FROM snake_lab.match_ledger) AS earned_days,
       (SELECT count(*)::int FROM snake_lab.login_session) AS sessions,
       (SELECT count(*)::int FROM snake_lab.account_event WHERE event_key='starter' AND delta=0) AS zero_starts`);
      Object.assign(result,publicAudit);
     }
     await writeLine({kind:'audit',result});
    }
   }finally{await cleanup();}
  })().catch(error=>{console.error(error.code??'fixture_audit_failed');process.exitCode=1;});
 });
 process.stdin.once('end',()=>{if(!auditStarted)void cleanup().catch(()=>{process.exitCode=1;});});
 // This pipe is read only by the fixture runner; do not print its contents.
 console.log(JSON.stringify({origin,accessCode:secret,ca:cert.toString('utf8')}));
}catch(error){await cleanup();console.error(error.code??error.message);process.exitCode=1;}
