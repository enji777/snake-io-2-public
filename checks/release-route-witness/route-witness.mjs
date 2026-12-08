import {createHash,X509Certificate} from 'node:crypto';
import {request} from 'node:https';

const HOST='127.0.0.1', MAX_BYTES=2*1024*1024;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const problem=code=>Object.assign(Error(code),{code});
const fail=code=>{throw problem(code);};
const must=(condition,code)=>{if(!condition)fail(code);};
const origins=/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/;
const fixedRoutes=new Set(['/health','/access']);
export const selectedAssets=Object.freeze({
 '/':'text/html',
 '/offline':'text/html',
 '/profile':'text/html',
 '/panel.js':'text/javascript',
 '/client.js':'text/javascript',
 '/style.css':'text/css',
 '/shell.js':'text/javascript',
 '/shell.css':'text/css',
 '/motion.js':'text/javascript',
 '/visual.js':'text/javascript',
 '/recovery.js':'text/javascript',
 '/skins.js':'text/javascript',
 '/peer-timeline.js':'text/javascript',
 '/audio.js':'text/javascript',
 '/audio-events.js':'text/javascript',
 '/training-lesson.js':'text/javascript',
});

// All callers use only a fixed manifest built from the independently read
// candidate bytes; never interpret hrefs or allow paths from a response.
function selectedPath(path){
 return typeof path==='string'&&(fixedRoutes.has(path)||Object.hasOwn(selectedAssets,path));
}
const type=r=>String(r.headers['content-type']??'').split(';',1)[0].trim();
const replyJson=r=>{
 try{return JSON.parse(r.body);}
 catch{fail('witness_invalid_json');}
};
const forbidRedirect=r=>must(r.status<300||r.status>399,'witness_unexpected_redirect');

export function pinnedLoopbackTransport(expectedOrigin,certificate){
 must(typeof expectedOrigin==='string'&&origins.test(expectedOrigin),'witness_origin_rejected');
 let origin,leaf;
 try{origin=new URL(expectedOrigin);leaf=new X509Certificate(certificate);}
 catch{fail('witness_origin_rejected');}
 must(origin.origin===expectedOrigin&&origin.hostname===HOST&&origin.port&&leaf.checkIP(HOST)===HOST,
      'witness_origin_rejected');
 const port=Number(origin.port);
 return async function local(path,{code,cookie}={}){
  // Absolute URLs, traversal, redirects and alternate ports cannot be handed
  // to the underlying request builder, including when a secret was supplied.
  must(selectedPath(path),'witness_route_rejected');
  must(code===undefined||path==='/access'&&cookie===undefined&&typeof code==='string'&&/^[a-f0-9]{48}$/.test(code),
       'witness_credentials_route_rejected');
  must(cookie===undefined||Object.hasOwn(selectedAssets,path)&&typeof cookie==='string'&&
       /^snake_staging=\d{10}\.[0-9a-f]{64}$/.test(cookie),'witness_cookie_route_rejected');
  const body=code===undefined?undefined:new URLSearchParams({code}).toString();
  return new Promise((ok,no)=>{
   const req=request({hostname:HOST,port,path,method:body===undefined?'GET':'POST',
    ca:certificate,agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',signal:AbortSignal.timeout(3500),
    headers:{Host:origin.host,'Accept-Encoding':'identity',
     ...(body===undefined?{}:{Origin:expectedOrigin,'Content-Type':'application/x-www-form-urlencoded',
      'Content-Length':Buffer.byteLength(body)}),...(cookie?{Cookie:cookie}:{})}},res=>{
    void (async()=>{
     const parts=[];let used=0;
     for await(const part of res){
      used+=part.length;must(used<=MAX_BYTES,'witness_response_limit');parts.push(part);
     }
     must(res.complete,'witness_response_incomplete');
     ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)});
    })().catch(error=>{req.destroy();no(error);});
   });
   req.once('error',()=>no(problem('witness_transport_failed')));
   req.once('socket',socket=>{
    socket.once('secureConnect',()=>{
     const peer=socket.getPeerCertificate();
     if(!socket.authorized||socket.remoteAddress!==HOST||socket.remotePort!==port||
        !Buffer.isBuffer(peer?.raw)||!peer.raw.equals(leaf.raw)){
      req.destroy(problem('witness_tls_peer_rejected'));return;
     }
     req.end(body); // Not even an HTTP request (or credentials) before pinned TLS.
    });
   });
  });
 };
}

function allowedAccessCookie(response){
 must(response.status===303&&response.headers.location==='/'&&response.body.length===0,'witness_gate_redirect_rejected');
 const cookies=response.headers['set-cookie'];
 must(Array.isArray(cookies)&&cookies.length===1,'witness_gate_cookie_rejected');
 const {1:cookie}=/^(snake_staging=\d{10}\.[0-9a-f]{64}); Path=\/; Max-Age=604800; HttpOnly; SameSite=Strict; Secure$/.exec(cookies[0])??{};
 must(cookie,'witness_gate_cookie_rejected');
 return cookie;
}

function assetMetadata(response,path){
 forbidRedirect(response);
 must(response.status===200&&type(response)===selectedAssets[path]&&response.headers['content-encoding']===undefined&&
   response.headers['content-range']===undefined&&response.headers['cache-control']==='no-store'&&
   response.headers['x-content-type-options']==='nosniff','witness_asset_response_rejected');
}

export async function witnessRelease({local,accessCode,badCode,expected}){
 must(typeof local==='function'&&accessCode!==badCode&&expected&&
  Object.keys(expected).length===Object.keys(selectedAssets).length&&
  Object.keys(selectedAssets).every(k=>Object.hasOwn(expected,k)&&/^[0-9a-f]{64}$/.test(expected[k])),
  'witness_manifest_invalid');
 const health=await local('/health');forbidRedirect(health);
 must(health.status===200&&type(health)==='application/json'&&replyJson(health)?.ok===true,'witness_health_failed');
 const gate=await local('/');forbidRedirect(gate);
 const challenge=gate.body.toString('utf8');
 must(gate.status===200&&type(gate)==='text/html'&&challenge.includes('<form method="post" action="/access">')&&
      !challenge.includes('src="/client.js"')&&!gate.headers['set-cookie'],'witness_gate_challenge_rejected');
 for(const path of Object.keys(selectedAssets).filter(k=>k!=='/')){
  const denied=await local(path);forbidRedirect(denied);
  must(denied.status===401&&type(denied)==='application/json'&&
       replyJson(denied)?.error==='staging_access_required','witness_anonymous_asset_exposed');
 }
 const incorrect=await local('/access',{code:badCode});forbidRedirect(incorrect);
 must(incorrect.status===401&&!incorrect.headers['set-cookie'],'witness_wrong_code_admitted');
 const cookie=allowedAccessCookie(await local('/access',{code:accessCode}));
 const observations={};
 for(const path of Object.keys(selectedAssets)){
  // This route is fixed: don't follow any Location value or page link.
  const response=await local(path,{cookie});assetMetadata(response,path);
  observations[path]={status:response.status,sha256:hash(response.body)};
 }
 const mismatches=Object.keys(selectedAssets).filter(key=>observations[key].sha256!==expected[key]);
 return Object.freeze({healthOk:true,anonymousGateLocked:true,authorizedSignedGate:true,
  selectedAssetsMatch:mismatches.length===0,mismatches,observations});
}
