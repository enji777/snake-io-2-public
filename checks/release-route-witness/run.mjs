import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer as createHttpsServer} from 'node:https';
import {createServer as reserveSocket} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeGamePage} from '../../unified/page.mjs';
import {digest} from '../../staging/gate.mjs';
import {makePersistentStagingLab} from '../../staging/persistent-lab.mjs';
import {selectedAssets,pinnedLoopbackTransport,witnessRelease} from './route-witness.mjs';

const OPT='--owned-local-release-route-witness',HOST='127.0.0.1';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const secret=()=>randomBytes(24).toString('hex');
const sources=Object.freeze({
 '/offline':'dist/index.html','/profile':'accounts/panel.html','/panel.js':'accounts/panel.js',
 '/client.js':'online/public/client.js','/style.css':'online/public/style.css',
 '/shell.js':'unified/shell.js','/shell.css':'unified/shell.css',
 '/motion.js':'online/public/motion.js','/visual.js':'online/public/visual.js','/recovery.js':'online/public/recovery.js',
 '/skins.js':'online/public/skins.js','/peer-timeline.js':'online/public/peer-timeline.js',
 '/audio.js':'online/public/audio.js','/audio-events.js':'online/public/audio-events.js',
 '/training-lesson.js':'online/public/training-lesson.js',
});
// This is generated from owned candidate files before any fixture request.
// The health or asset web responses never define the expected hashes.
async function authoredManifest(){
 assert.deepEqual(Object.keys(selectedAssets).filter(k=>k!=='/').sort(),Object.keys(sources).sort());
 const hashes={'/':hash(makeGamePage())};
 for(const [route,path] of Object.entries(sources))hashes[route]=hash(await readFile(new URL('../../'+path,import.meta.url)));
 return Object.freeze(hashes);
}
async function listen(s,port=0){
 s.listen(port,HOST);await once(s,'listening');
 const addr=s.address();assert.equal(addr.address,HOST);return addr.port;
}
async function stopTrap(s){
 if(!s?.listening)return;
 const closed=new Promise((ok,no)=>s.close(error=>error?no(error):ok()));s.closeAllConnections();await closed;
}
let phase='manifest';
async function run(){
 const expected=await authoredManifest();
 const root=await mkdtemp(join(tmpdir(),'snake-release-route-witness-'));
 let lab,trap,trapHits=0;
 try{
  phase='owned_tls_fixture';
  const certs=join(root,'tls'),data=join(root,'stage');
  await Promise.all([mkdir(certs,{mode:0o700}),mkdir(data,{mode:0o700})]);
  await writeFile(join(data,'.snake-owned-stage-lab'),'snake-owned-stage-lab-v1\n',{mode:0o600});
  const keyPath=join(certs,'key.pem'),certPath=join(certs,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
   '-subj','/CN=Disposable local release witness','-addext','subjectAltName=IP:127.0.0.1',
   '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
  const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
  const tls={key,cert,minVersion:'TLSv1.2'};
  trap=createHttpsServer(tls,(req,res)=>{trapHits++;req.resume();res.writeHead(410);res.end();});
  const outside='https://'+HOST+':'+await listen(trap);
  const reservation=reserveSocket(),port=await listen(reservation);
  await new Promise((ok,no)=>reservation.close(error=>error?no(error):ok()));
  const origin='https://'+HOST+':'+port;
  const accessCode=secret(),badCode=secret();
  assert.notEqual(accessCode,badCode);
  lab=makePersistentStagingLab({directory:data,codeHash:digest(accessCode),publicOrigin:origin,tls});
  let mode='normal',staleWrites=0,redirectWrites=0;
  // Controlled negative fault injection in the test listener only. No app
  // source or archive file is edited. In both paths the original app handler
  // still decides authentication, gate response, content-type and status.
  lab.prependListener('request',(req,res)=>{
   if(mode==='stale'&&req.method==='GET'&&req.url==='/client.js'&&req.headers.cookie!==undefined){
    const send=res.end.bind(res);
    res.end=function(data,...options){
     if(res.statusCode===200&&data!==undefined){
      staleWrites++;
      return send(Buffer.from('/* synthetic stale bundle is not the selected build */\n'),...options);
     }
     return send(data,...options);
    };
   }
   if(mode==='off_origin_redirect'&&req.method==='POST'&&req.url==='/access'){
    const write=res.writeHead.bind(res);
    res.writeHead=function(status,headers,...rest){
     if(status===303){
      redirectWrites++;
      return write(status,{...headers,Location:outside+'/credential-sink'},...rest);
     }
     return write(status,headers,...rest);
    };
   }
  });
  assert.equal(await listen(lab,port),port);
  const local=pinnedLoopbackTransport(origin,cert);
  const config={local,accessCode,badCode,expected};

  phase='accepted_exact_gated_bytes';
  const accepted=await witnessRelease(config);
  assert.equal(accepted.healthOk,true);
  assert.equal(accepted.anonymousGateLocked,true);
  assert.equal(accepted.authorizedSignedGate,true);
  assert.equal(accepted.selectedAssetsMatch,true);
  assert.deepEqual(accepted.mismatches,[]);
  assert.equal(Object.keys(accepted.observations).length,16);

  phase='healthy_stale_asset_not_accepted';
  mode='stale';
  const stale=await witnessRelease(config);
  assert.equal(stale.healthOk,true);
  assert.equal(stale.authorizedSignedGate,true);
  assert.equal(stale.observations['/client.js'].status,200);
  assert.equal(stale.selectedAssetsMatch,false);
  assert.deepEqual(stale.mismatches,['/client.js']);
  assert.equal(staleWrites,1);

  phase='off_origin_redirect_and_outside_input_rejected';
  mode='off_origin_redirect';
  await assert.rejects(witnessRelease(config),{code:'witness_gate_redirect_rejected'});
  assert.equal(redirectWrites,1);
  await assert.rejects(local(outside+'/access',{code:accessCode}),{code:'witness_route_rejected'});
  await assert.rejects(local('//'+HOST+':'+new URL(outside).port+'/access',{code:accessCode}),{code:'witness_route_rejected'});
  await assert.rejects(local('/client.js',{code:accessCode}),{code:'witness_credentials_route_rejected'});
  await assert.rejects(local('/health',{cookie:'snake_staging=1234567890.'+'a'.repeat(64)}),
   {code:'witness_cookie_route_rejected'});
  assert.throws(()=>pinnedLoopbackTransport('https://localhost:'+port,cert),{code:'witness_origin_rejected'});
  assert.equal(trapHits,0);
  assert.deepEqual(await authoredManifest(),expected);
  return {scope:'one own disposable SQLite HTTPS stage; no hosted server',
   good:{publicHealth200:accepted.healthOk,anonymousGateLocked:accepted.anonymousGateLocked,
    exactAuthorizedStageGate:accepted.authorizedSignedGate,selectedAssetsMatch:accepted.selectedAssetsMatch,
    assets:Object.fromEntries(Object.entries(accepted.observations).map(([route,value])=>[route,value.sha256]))},
   stale:{publicHealth200:stale.healthOk,gateWorks:stale.authorizedSignedGate,assetStatus200:stale.observations['/client.js'].status===200,
    mismatch:stale.mismatches,selectedAssetsMatch:stale.selectedAssetsMatch},
   offOriginRedirectRejected:true,arbitraryTargetAndSecretRouteRejected:true,
   outsideRequestCount:trapHits,readinessAndGameplayNotClaimed:true};
 }finally{
  phase='owned_cleanup';
  try{if(lab)await lab.stop();}
  finally{await stopTrap(trap);}
  await rm(root,{force:true,recursive:true});
 }
}

if(process.argv.length!==3||process.argv[2]!==OPT){
 console.log(JSON.stringify({status:'skipped',scope:'explicit owned-local-release-route-witness opt-in required'}));
}else{
 try{console.log(JSON.stringify(await run()));}
 catch(error){console.log(JSON.stringify({status:'unverified',phase,reason:error?.code??'fixture_invariant'}));process.exitCode=1;}
}
