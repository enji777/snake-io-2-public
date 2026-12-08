import {assertPostgresStarterProfile,STARTER_PROFILE_MISMATCH} from '../accounts/postgres-lab/account-economy-fence.mjs';
import {resolveAccountEconomyProfile} from '../accounts/account-economy-profile.mjs';
import {ChildProcess} from 'node:child_process';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {X509Certificate} from 'node:crypto';
import {createServer as createHttpsServer} from 'node:https';
import {lstatSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {makeUnifiedServer} from '../server.mjs';
import {readOwnedRoundDiagnostics} from '../online/server.mjs';
import {makeOwnedOpsPanel,readOwnedSqliteQueue} from './owned-ops-panel.mjs';
import {makeOwnedPostgresQueueReader} from './owned-pg-queue.mjs';
import {makeStagingGate} from './gate.mjs';

const marker='.snake-owned-stage-lab',mark='snake-owned-stage-lab-v1\n';
const storage='snake-stage-lab.sqlite';
const armedWideConfigs=new WeakMap();
const armedNativeTransports=new WeakMap(), armedDiagnostics=new WeakSet();
const pendingPgAssembly=new WeakMap(), armedTimings=new WeakSet();
export const ownedPersistentTimingDiagnostics=config=>armedTimings.has(config);
const armedAccounts=new WeakMap(),ownedAccountOptions=new WeakMap(),armedCompact=new WeakMap();
export const ownedPersistentCompactRequest=config=>armedCompact.get(config)??null;
export const ownedPersistentAccountRequest=config=>armedAccounts.get(config)??null;
export const readOwnedStageAccountOptions=token=>ownedAccountOptions.get(token)??null;

// Only a base config registered by the owned PG factory below can be
// assembled as a gated native PG app. The durable factory adds its adapter.
export function assembleOwnedPostgresStage(base,merged){
 const arm=pendingPgAssembly.get(base);
 if(!arm)return makeUnifiedServer(merged);
 pendingPgAssembly.delete(base);
 return arm(merged);
}
export const ownedPersistentOpsDiagnostics=config=>armedDiagnostics.has(config);

// Read-only capability resolver used by the unified factory. No caller-supplied
// flag, account adapter or callback can insert an entry into this map.
export const ownedPersistentWideRequest=config=>armedWideConfigs.get(config)??null;
export const ownedPersistentStageTransport=config=>armedNativeTransports.get(config)??null;

function nativeTransport(tls){
 const valid=value=>(typeof value==='string'||Buffer.isBuffer(value))&&value.length>0&&value.length<=128*1024;
 if(!tls||!valid(tls.key)||!valid(tls.cert))throw Error('owned_stage_lab_tls_material_invalid');
 try{
  const {key,cert}=tls;
  const leaf=new X509Certificate(cert),now=Date.now();
  if(leaf.checkIP('127.0.0.1')!=='127.0.0.1'||+leaf.validFromDate>now||+leaf.validToDate<=now)
   throw Error('invalid_leaf');
  // Node validates the key/certificate pair now, before owning the SQLite DB.
  return createHttpsServer({key,cert,minVersion:'TLSv1.2',handshakeTimeout:5000});
 }catch{throw Error('owned_stage_lab_tls_material_invalid');}
}
const names=new Set([marker,...[storage,storage+'.match-authority.sqlite'].flatMap(n=>[n,n+'-wal',n+'-shm',n+'-journal'])]);
const owner=info=>!process.getuid||info.uid===process.getuid();
const privateMode=info=>process.platform==='win32'||(info.mode&0o077)===0;

export function ownedLabFile(directory){
 if(typeof directory!=='string'||!isAbsolute(directory))throw Error('owned_stage_lab_directory_required');
 const dir=resolve(directory), info=lstatSync(dir);
 if(!info.isDirectory()||!owner(info)||!privateMode(info)||realpathSync(dir)!==dir)
  throw Error('owned_stage_lab_directory_required');
 for(const name of readdirSync(dir)){
  const file=lstatSync(join(dir,name));
  if(!names.has(name)||!file.isFile()||file.nlink!==1||!owner(file))throw Error('owned_stage_lab_file_unsafe');
 }
 const file=join(dir,marker),stamp=lstatSync(file,{throwIfNoEntry:false});
 if(!stamp?.isFile()||stamp.size!==Buffer.byteLength(mark)||!privateMode(stamp)||readFileSync(file,'utf8')!==mark)
  throw Error('owned_stage_lab_marker_required');
 return join(dir,storage);
}

// Deliberately separate from staging/render.mjs. No entrypoint, environment
// switch, remote driver, production DB, recovery/export or automatic rollout.
function parseOrigin(publicOrigin){
 if(typeof publicOrigin!=='string'||!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(publicOrigin))
  throw Error('owned_stage_lab_tls_origin_required');
 let origin;
 try{origin=new URL(publicOrigin);}catch{throw Error('owned_stage_lab_tls_origin_required');}
 if(!origin.port)throw Error('owned_stage_lab_tls_origin_required');
 return origin;
}

function prepareStage({origin,transport,codeHash,operatorCodeHash,wideTraining,readQueue,accountFlags,compact=false,abortDiagnostics=false,blockDiagnostics=false,capacityFixture=false,timingFixture=false}){
 if(operatorCodeHash!==undefined&&(!transport||typeof operatorCodeHash!=='string'||
    !/^[a-f0-9]{64}$/.test(operatorCodeHash)||operatorCodeHash===codeHash))throw Error('owned_ops_configuration');
 const {requestGate,stagedWideTrainingRequest,ownedStageRequest}=makeStagingGate({codeHash,wideTraining,markOwnedRequests:!!accountFlags||compact});
 let server;
 const ops=operatorCodeHash===undefined?null:makeOwnedOpsPanel({codeHash:operatorCodeHash,origin:origin.origin,
  readRooms:()=>readOwnedRoundDiagnostics(server),readQueue,abortDiagnostics,blockDiagnostics});
 const exact=req=>{
  const h=req.headers,s=req.socket,address=server?.listening&&server.address();
  return !!address&&address.address==='127.0.0.1'&&s.encrypted===true&&s.remoteAddress==='127.0.0.1'&&s.localAddress==='127.0.0.1'&&
     s.localPort===address.port&&h.host===origin.host&&(h.origin===undefined||h.origin===origin.origin)&&
     [undefined,'same-origin','none'].includes(h['sec-fetch-site'])&&
     req.headersDistinct.host?.length===1&&(req.headersDistinct.origin?.length??0)<=1&&
     (req.headersDistinct['sec-fetch-site']?.length??0)<=1&&
     !Object.keys(h).some(k=>k==='forwarded'||k==='via'||k==='x-real-ip'||k.startsWith('x-forwarded-'));
 };
 const ownRequest=req=>ownedStageRequest?.(req)===true&&exact(req)&&['snake_session','snake_staging'].every(key=>
  String(req.headers.cookie??'').split(';').filter(part=>part.trim().startsWith(key+'=')).length<=1);
 const gated=ops?async(req,res,url)=>{
  if(await requestGate(req,res,url))return true;
  return ops&&exact(req)?ops(req,res,url):false;
 }:requestGate;
 const base={maxRooms:capacityFixture?16:12,maxPlayers:8,secureCookies:true,publicOrigin:origin.origin,requestGate:gated};
 function assemble(config){
  if(ops)armedDiagnostics.add(config);
  if(timingFixture)armedTimings.add(config);
  if(stagedWideTrainingRequest)armedWideConfigs.set(config,req=>{
   const address=server?.listening&&server.address();
   return address?.address==='127.0.0.1'&&req.socket.localAddress===address.address&&
    req.socket.localPort===address.port&&req.socket.remoteAddress===address.address&&
    req.headers.host===origin.host&&(req.headers.origin===undefined||req.headers.origin===origin.origin)&&
    stagedWideTrainingRequest(req);
  });
  if(transport)armedNativeTransports.set(config,transport);
  if(accountFlags)armedAccounts.set(config,{...accountFlags,allow:ownRequest});
  if(compact)armedCompact.set(config,req=>ownRequest(req)&&(req.headersDistinct['x-snake-snapshot']?.length??0)<=1);
  try{server=makeUnifiedServer(config);return server;}
  finally{armedWideConfigs.delete(config);armedNativeTransports.delete(config);armedDiagnostics.delete(config);armedAccounts.delete(config);armedCompact.delete(config);}
 }
 function restrictListen(server){
  const listen=server.listen.bind(server);
  server.listen=(port,host,...rest)=>{
   if(host!=='127.0.0.1'||!Number.isInteger(port)||port<0||port>65535)
    throw Error('owned_stage_lab_loopback_bind_required');
   if(transport&&port!==Number(origin.port))throw Error('owned_stage_lab_tls_port_required');
   return listen(port,host,...rest);
  };
  return server;
 }
 return {base,assemble,restrictListen,ownRequest};
}

export function makePersistentStagingLab({directory,codeHash,publicOrigin,roundOptions,wideTraining=false,tls,operatorCodeHash}={}){
 const origin=parseOrigin(publicOrigin),transport=tls===undefined?null:nativeTransport(tls);
 const dbPath=ownedLabFile(directory);
 const stage=prepareStage({origin,transport,codeHash,operatorCodeHash,wideTraining,readQueue:()=>readOwnedSqliteQueue(dbPath)});
 return stage.restrictListen(stage.assemble(Object.freeze({...stage.base,dbPath,roundOptions})));
}

function assertOwnedPgChild({root,postmaster,port,database,password}={}){
 const fail=()=>Error('owned_stage_pg_fixture_required');
 if(process.platform!=='linux'||process.getuid()===0||typeof root!=='string'||
    !isAbsolute(root)||dirname(root)!==realpathSync(tmpdir())||!/^snake-stage-pg-owned-[A-Za-z0-9]{6,}$/.test(basename(root))||
    !(postmaster instanceof ChildProcess)||!Number.isSafeInteger(postmaster.pid)||postmaster.exitCode!==null||postmaster.signalCode!==null||
    typeof database!=='string'||!/^snake_lab_owned_[a-f0-9]{12,24}$/.test(database)||
    typeof password!=='string'||!/^[a-f0-9]{48}$/.test(password)||
    !Number.isInteger(port)||port<1024||port>65535)throw fail();
 const dir=join(root,'db');
 for(const path of [root,dir]){
  const stat=lstatSync(path);
  if(!stat.isDirectory()||!owner(stat)||!privateMode(stat)||realpathSync(path)!==path)throw fail();
 }
 const pidFile=join(dir,'postmaster.pid'),info=lstatSync(pidFile);
 if(!info.isFile()||info.nlink!==1||!owner(info)||info.size>4096)throw fail();
 const lines=readFileSync(pidFile,'utf8').split('\n');
 if(lines[0]!==String(postmaster.pid)||lines[1]!==dir||lines[3]!==String(port)||lines[4]!==''||lines[5]!=='127.0.0.1')throw fail();
 const status=readFileSync('/proc/'+postmaster.pid+'/status','utf8');
 if(!new RegExp('^PPid:\\s+'+process.pid+'$','m').test(status))throw fail();
}

export async function openOwnedPostgresStagingLab({owned,codeHash,operatorCodeHash,publicOrigin,tls,wideTraining=false,
 roundOptions,onAuthorityLost,sessionRevocation=false,accountRecovery,accountExport=false,compact=false,abortDiagnostics=false,blockDiagnostics=false,capacityFixture=false,timingFixture=false,accountEconomyProfile}={}){
 const economy=resolveAccountEconomyProfile(accountEconomyProfile);
 const origin=parseOrigin(publicOrigin),transport=nativeTransport(tls);
 if(typeof onAuthorityLost!=='function'||typeof sessionRevocation!=='boolean'||typeof accountExport!=='boolean'||typeof compact!=='boolean'||typeof abortDiagnostics!=='boolean'||typeof blockDiagnostics!=='boolean'||typeof capacityFixture!=='boolean'||typeof timingFixture!=='boolean'||timingFixture&&compact||capacityFixture&&(wideTraining||compact)||(abortDiagnostics||blockDiagnostics)&&operatorCodeHash===undefined||!owned||Number(origin.port)===owned.port)
  throw Error('owned_stage_pg_configuration');
 const fixture=Object.freeze({...owned});
 // No DATABASE_URL, profiles, inherited TLS, or exported network service.
 assertOwnedPgChild(fixture);
 const {Pool,Client}=createRequire(new URL('../accounts/postgres-lab/package.json',import.meta.url))('pg');
 const params={host:'127.0.0.1',port:fixture.port,database:fixture.database,user:'snake_runtime',
  password:fixture.password,ssl:false,sslnegotiation:'postgres',replication:'false',
  options:'-c search_path=pg_catalog,public',connectionTimeoutMillis:1500,statement_timeout:2000,query_timeout:2600};
 async function verifyPeer(client,{role=params.user,session=params.user,owner=false,notLogin=false}={}){
  assertOwnedPgChild(fixture);
  const socket=client.connection.stream;
  if(socket.localAddress!==params.host||socket.remoteAddress!==params.host||socket.remotePort!==params.port)
   throw Error('owned_stage_pg_fixture_required');
  const {rows:[row]}=await client.query(`SELECT current_user AS role,session_user AS session,
   current_database() AS database,pg_backend_pid() AS backend,
   current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS synchronous,
   (SELECT NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    FROM pg_catalog.pg_roles WHERE rolname=current_user) AS restricted,
   (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) AS superuser,
   (SELECT rolcanlogin FROM pg_catalog.pg_roles WHERE rolname=current_user) AS can_login`);
  if(row?.role!==role||row.session!==session||row.database!==params.database||row.superuser!==owner||row.can_login!==!notLogin||
     (!owner&&row.restricted!==true)||
     row.fsync!=='on'||row.synchronous!=='on'||!Number.isSafeInteger(row.backend)||
     !new RegExp('^PPid:\\s+'+fixture.postmaster.pid+'$','m').test(readFileSync('/proc/'+row.backend+'/status','utf8')))
   throw Error('owned_stage_pg_fixture_required');
  assertOwnedPgChild(fixture);
 }
 const client=new Client(params),ignore=()=>{};
 client.on('error',ignore);
 try{
  await client.connect();await verifyPeer(client);
  await client.query('BEGIN READ ONLY');
  try{await assertPostgresStarterProfile(client,economy.name);await client.query('COMMIT');}
  catch(error){await client.query('ROLLBACK');throw error;}

  if(abortDiagnostics&&!((await client.query(
   "SELECT has_function_privilege(current_user,'snake_lab.ops_aborted_recent_v1()','EXECUTE') AS verified"
  )).rows[0]?.verified===true))throw Error('owned_ops_abort_diagnostics_required');
  if(blockDiagnostics&&!((await client.query(
   "SELECT has_function_privilege(current_user,'snake_lab.ops_explicit_block_counts_v1()','EXECUTE') AS verified"
  )).rows[0]?.verified===true))throw Error('owned_ops_block_diagnostics_required');
 }
 catch(error){if(error.message===STARTER_PROFILE_MISMATCH)throw error;throw Error('owned_stage_pg_fixture_required');}
 finally{await client.end();}
 const pool=new Pool({...params,max:8,verify(client,done){
  client.on('error',ignore);
  const finish=error=>{client.off('error',ignore);done(error);};
  void verifyPeer(client).then(()=>finish(),()=>finish(Error('owned_stage_pg_fixture_required')));
 }});
 let serverOptions,recovery=null;
 const flags=sessionRevocation||accountRecovery!==undefined||accountExport?{sessionRevocation,recovery:accountRecovery!==undefined,accountExport}:null;
 const stagingAccountCapability=flags?Object.freeze({}):undefined;
 try{
  if(accountRecovery!==undefined){
   const {openOwnedPgRecovery}=await import('./owned-pg-recovery.mjs');
   recovery=await openOwnedPgRecovery({config:accountRecovery,params,Pool,Client,verifyPeer});
  }
  const exportStore=accountExport?(await import('../accounts/postgres-lab/owned-native-export-store.mjs')).makeOwnedNativeExportStore(pool):null;
  const stage=prepareStage({origin,transport,codeHash,operatorCodeHash,wideTraining,readQueue:makeOwnedPostgresQueueReader(pool,{abortDiagnostics,blockDiagnostics}),accountFlags:flags,compact,abortDiagnostics,blockDiagnostics,capacityFixture,timingFixture});
  if(stagingAccountCapability)ownedAccountOptions.set(stagingAccountCapability,{...flags,allow:stage.ownRequest,recovery:recovery?.repository,exportStore});
  serverOptions=Object.freeze({...stage.base,roundOptions});
  pendingPgAssembly.set(serverOptions,stage.assemble);
  const {openDurablePostgresServer}=await import('../accounts/postgres-lab/durable-server.mjs');
  const server=await openDurablePostgresServer(pool,{serverOptions,accountsOptions:{secureCookies:true,publicOrigin:origin.origin,stagingAccountCapability,blockedRewardStatus:blockDiagnostics,accountEconomyProfile:economy.name},onAuthorityLost});
  if(recovery){
   server.once('close',()=>{void recovery.close().catch(()=>{});});
   const stop=server.stop.bind(server);
   server.stop=async(...args)=>{try{return await stop(...args);}finally{await recovery.close();}};
  }
  return stage.restrictListen(server);
 }catch(error){void pool.end().catch(()=>{});if(recovery)await recovery.close();throw error;}
 finally{pendingPgAssembly.delete(serverOptions);if(stagingAccountCapability)ownedAccountOptions.delete(stagingAccountCapability);}
}
