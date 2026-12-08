import {once} from 'node:events';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {openDurablePostgresServer} from '../accounts/postgres-lab/durable-server.mjs';
import {openVerifiedPostgresRuntime,verifyPostgresTargetOnly} from '../accounts/postgres-lab/hosted-pg-transport.mjs';
import {makeStagingGate} from './gate.mjs';
import {makeAccountMutationFence} from './account-mutation-fence.mjs';
import {makeClosedPgCompactToken} from './closed-pg-compact.mjs';
import {COMPACT_SNAPSHOT_V3} from '../online/public/snapshot-wire-v3.js';

const invalid=()=>Error('closed_postgres_configuration_invalid');
const number=value=>typeof value==='string'&&/^[1-9][0-9]{0,4}$/.test(value)?Number(value):NaN;
const assertPort=value=>{if(!Number.isInteger(value)||value<1||value>65535)throw invalid();};
const safeDetail=()=>{}; // Never send raw driver, HTTP, or provider diagnostics to output.
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(value));return true;
};
function readPostgresTargetConfig(env){
 if(env.SNAKE_ACCOUNT_STORAGE!=='postgres'||(env.DATABASE_URL??'').trim()!=='')throw invalid();
 return {endpointHost:env.SNAKE_PG_HOST,port:number(env.SNAKE_PG_PORT),tlsServerName:env.SNAKE_PG_TLS_NAME,
  database:env.SNAKE_PG_DATABASE,password:env.SNAKE_PG_PASSWORD,caPem:env.SNAKE_PG_CA_PEM,
  accountEconomyProfile:env.SNAKE_ACCOUNT_PROFILE};
}
export function readClosedPostgresConfig(env){
 if(env.SNAKE_SNAPSHOT_WIRE!==undefined&&env.SNAKE_SNAPSHOT_WIRE!==COMPACT_SNAPSHOT_V3)throw invalid();
 return {port:number(env.PORT),publicOrigin:env.SNAKE_PUBLIC_ORIGIN,codeHash:env.STAGING_CODE_SHA256,
  compactWire:env.SNAKE_SNAPSHOT_WIRE===COMPACT_SNAPSHOT_V3,postgres:readPostgresTargetConfig(env)};
}

async function endUnusedPool(pool){
 if(!pool||pool.ending)return;
 const abort=new AbortController();
 try{
  await Promise.race([pool.end(),delay(2500,undefined,{signal:abort.signal})]);
 }catch{}finally{abort.abort();}
}

// Only behind an HTTPS reverse proxy that preserves the canonical Host,
// connects on loopback and has its own admission gate during handoff.
// No provider configuration or automatic promotion is performed here.
export async function launchClosedPostgres({postgres,publicOrigin,codeHash,port,compactWire=false}={},driver,{
 signal,onFatal=safeDetail,drainMs=20000,maintenanceMs=75000
}={}){
 assertPort(port);
 let origin;
 try{origin=new URL(publicOrigin);}catch{throw invalid();}
 if(origin.protocol!=='https:'||origin.origin!==publicOrigin||postgres?.port===port&&postgres.endpointHost==='127.0.0.1'||
   typeof compactWire!=='boolean'||typeof onFatal!=='function'||![drainMs,maintenanceMs].every(ms=>Number.isSafeInteger(ms)&&ms>=1&&ms<=90000))
  throw invalid();
 const {requestGate,ownedStageRequest}=makeStagingGate({codeHash,secure:true,markOwnedRequests:compactWire});
 const accountMutationFence=makeAccountMutationFence();
 const closedPgCompactToken=compactWire?makeClosedPgCompactToken(origin,ownedStageRequest):undefined;
 signal?.throwIfAborted();
 let pool,server,ready=false,draining,ending,failed=false;
 const gated=async(req,res,url)=>{
  const raw=req.url??'';
  if(req.headersDistinct.host?.length!==1||req.headers.host!==origin.host||
     !raw.startsWith('/')||/^\/[\/\\]/.test(raw))return reply(res,421,{error:'wrong_host'});
  if(req.method==='GET'&&raw==='/deployment-ready')
   return reply(res,ready?200:503,{ready});
  if(req.method==='POST'&&((req.headersDistinct.origin?.length??0)>1||
    req.headers.origin!==undefined&&req.headers.origin!==publicOrigin||
    (req.headersDistinct['sec-fetch-site']?.length??0)>1||
    req.headers['sec-fetch-site']==='cross-site'))
   return reply(res,403,{error:'origin_rejected'});
  return requestGate(req,res,url);
 };
 try{
  pool=await openVerifiedPostgresRuntime(postgres,driver);
  signal?.throwIfAborted();
  server=await openDurablePostgresServer(pool,{
   serverOptions:{maxRooms:12,maxPlayers:8,secureCookies:true,publicOrigin,requestGate:gated,closedPgCompactToken,accountMutationFence,onError:safeDetail},
   accountsOptions:{secureCookies:true,publicOrigin,accountEconomyProfile:postgres.accountEconomyProfile,onError:safeDetail},
   onAuthorityLost(){
    failed=true;ready=false;
    onFatal('closed_postgres_authority_lost');
   }
  });
  signal?.throwIfAborted();
  const listening=once(server,'listening',{signal});
  server.listen(port,'127.0.0.1');
  await listening;
  if(failed)throw Error('closed_postgres_authority_lost');
  ready=true;
 }catch(error){
  if(server)await server.stop().catch(safeDetail);
  else await endUnusedPool(pool);
  throw error;
 }
 // Only the owning process can trigger this one-way transition. It is
 // deliberately not an admin HTTP route and it does not migrate a database.
 const begin=timeoutMs=>{
  ready=false;
  accountMutationFence.seal();
  return draining??=Promise.all([server.beginDrain({timeoutMs}),accountMutationFence.waitForIdle(timeoutMs)])
   .then(([matches,accountsIdle])=>matches.status==='drained'&&accountsIdle&&!failed);
 };
 return Object.freeze({
  maintenance(){return begin(maintenanceMs);},
  shutdown(){
   return ending??=(async()=>{
    let clean=false;
    try{
     clean=await begin(drainMs);
     return clean&&!failed;
    }finally{
     await server.stop({flushFinals:clean&&!failed});
    }
   })();
  }
 });
}
async function run(){
 const controller=new AbortController();
 let service,maintaining=false,stopping=false,watchdog;
 const startupWatchdog=setTimeout(()=>process.exit(1),25000);
 startupWatchdog.unref();
 const finish=(code,kind)=>{
  clearTimeout(startupWatchdog);
  if(code){
   process.exitCode=code;
   // A cleanup error can leave a handle open. Allow normal fast exit,
   // but never cancel the shutdown bound while a handle is retained.
   if(!watchdog){
    watchdog=setTimeout(()=>process.exit(code),2500);
    watchdog.unref();
   }
  }else clearTimeout(watchdog);
  if(kind)process.stderr.write(kind+'\n');
 };
 const stop=()=>{
  if(stopping)return;
  stopping=true;
  // Bound supervisor time, even if a driver socket fails to release.
  watchdog=setTimeout(()=>process.exit(1),27000);
  watchdog.unref();
  if(!service){controller.abort();return;}
  void service.shutdown().then(
   clean=>finish(clean?0:1,clean?null:'closed_postgres_drain_incomplete'),
   ()=>finish(1,'closed_postgres_shutdown_failed'));
 };
 const maintenance=()=>{
  if(maintaining||stopping)return;
  if(!service){process.stderr.write('closed_postgres_maintenance_not_ready\n');return;}
  maintaining=true;
  process.stdout.write('closed_postgres_maintenance_started\n');
  void service.maintenance().then(
   clean=>{if(clean)process.stdout.write('closed_postgres_drained\n');
    else process.stderr.write('closed_postgres_maintenance_incomplete\n');},
   ()=>process.stderr.write('closed_postgres_maintenance_incomplete\n'));
 };
 for(const name of ['SIGINT','SIGTERM'])process.on(name,stop);
 process.on('SIGUSR2',maintenance);
 try{
  const config=readClosedPostgresConfig(process.env);
  const driver=createRequire(new URL('../accounts/postgres-lab/package.json',import.meta.url))('pg');
  service=await launchClosedPostgres(config,driver,{
   signal:controller.signal,onFatal:kind=>{
    finish(1);
    // The durable wrapper has already fenced HTTP and bounded pool cleanup.
    // Terminate this process rather than trying to re-acquire ownership.
    const forced=setTimeout(()=>process.exit(1),1000);
    forced.unref();
    process.stderr.write(kind+'\n',()=>process.exit(1));
   }
  });
  clearTimeout(startupWatchdog);
  if(stopping){
   const clean=await service.shutdown();
   finish(clean?0:1,clean?null:'closed_postgres_drain_incomplete');
  }else process.stdout.write('closed_postgres_ready\n');
 }catch(error){
  const kinds=new Set(['closed_postgres_configuration_invalid','postgres_transport_configuration_invalid',
   'postgres_transport_unverified','postgres_target_preflight_failed','match_authority_in_use','authority_startup_timeout']);
  finish(stopping&&error?.name==='AbortError'?0:1,stopping&&error?.name==='AbortError'?null:
   kinds.has(error?.message)?error.message:'closed_postgres_start_failed');
 }
}
async function checkPostgresTarget(){
 const timeout=setTimeout(()=>{
  process.stderr.write('closed_postgres_target_check_timeout\n');
  process.exit(1);
 },18000);
 // An uncooperative driver must not keep an operator check hanging.
 timeout.unref();
 try{
  const config=readPostgresTargetConfig(process.env);
  const driver=createRequire(new URL('../accounts/postgres-lab/package.json',import.meta.url))('pg');
  await verifyPostgresTargetOnly(config,driver);
  process.stdout.write('closed_postgres_target_checked\n');
  clearTimeout(timeout);
 }catch(error){
  const kinds=new Set(['closed_postgres_configuration_invalid','postgres_transport_configuration_invalid',
   'postgres_transport_unverified','postgres_target_preflight_failed']);
  process.stderr.write((kinds.has(error?.message)?error.message:'closed_postgres_target_check_failed')+'\n');
  process.exitCode=1;
  // Keep the bound for any driver handle left open after a failed cleanup.
 }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const args=process.argv.slice(2);
 if(!args.length)await run();
 else if(args.length===1&&args[0]==='--check-postgres')await checkPostgresTarget();
 else{process.stderr.write('closed_postgres_cli_usage\n');process.exitCode=2;}
}
