import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {createAccounts} from './accounts.mjs';
import {exactRecoveryBody,localRecoveryOrigin,makeRecoveryHttp} from './recovery-http.mjs';

const PASSWORD='Sn4k-r',NEW_PASSWORD='synthetic-recovery-changed';
const USER='Recovery_One',CODE='aabbccdd-eeff0011-23456789-abcdef03';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const pickCookie=response=>response.cookies[0].split(';',1)[0];

async function boot(t,{enabled=true}={}){
 let accounts;
 const server=createServer(async(req,res)=>{if(!await accounts.handle(req,res)){res.writeHead(404);res.end();}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const errors=[];
 accounts=createAccounts({publicOrigin:origin,recoveryEnabled:enabled,sessionRevocationEnabled:true,onError:e=>errors.push(e.message)});
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));accounts.close();});
 const send=async(path,{data,raw,headers={}}={})=>{
  const body=raw??(data===undefined?undefined:JSON.stringify(data));
  return new Promise((resolve,reject)=>{
   const outgoing=request(origin+'/api/account/'+path,{method:body===undefined?'GET':'POST',
    headers:{...(body===undefined?{}:{'content-type':'application/json','content-length':Buffer.byteLength(body)}),...headers}},
    incoming=>{
     const parts=[];incoming.on('data',x=>parts.push(x));incoming.on('error',reject);incoming.on('end',()=>{
      try{resolve({status:incoming.statusCode,headers:incoming.headers,data:JSON.parse(Buffer.concat(parts)),cookies:incoming.headers['set-cookie']??[]});}
      catch(error){reject(error);}
     });
    });
   outgoing.on('error',reject);outgoing.end(body);
  });
 };
 return {origin,send,errors};
}

test('recovery requires explicit local opt-in and exact configuration',async t=>{
 assert.equal(localRecoveryOrigin(false,undefined,false),null);
 assert.equal(localRecoveryOrigin(true,'https://localhost:8123',true).origin,'https://localhost:8123');
 for(const [origin,secure] of [[undefined,false],['https://example.test',true],['https://localhost:8123',false],
  ['http://127.0.0.1/path',false],['http://127.0.0.1',true],['http://user@localhost',false]])
  assert.throws(()=>localRecoveryOrigin(true,origin,secure),/recovery_loopback_origin_required/);
 const {send,origin}=await boot(t,{enabled:false});
 for(const route of ['issue-csrf','redeem-csrf'])assert.equal((await send('recovery/'+route)).status,404);
 for(const route of ['generate','redeem'])assert.equal((await send('recovery/'+route,{data:{},headers:{origin}})).status,404);
});

test('exact recovery JSON requires unique string fields without extras or invalid UTF-8',()=>{
 const parse=value=>exactRecoveryBody(Buffer.isBuffer(value)?value:Buffer.from(value),['username','code'],fail);
 assert.deepEqual({...parse(' { "code": "abc", "userna\\u006de": "User" } ')},{code:'abc',username:'User'});
 for(const value of ['{"username":"A","username":"B"}','{"username":"A","userna\\u006de":"B"}',
  '{"username":"A","code":"abc","extra":""}','{"username":"A"}','{"username":5,"code":"abc"}','{"username":"A","code":{"x":"y"}}',
  '{"username":"A","code":"abc"}{}','[]','{"username":"A","code":"a\nb"}',Buffer.from([0xff])])
  assert.throws(()=>parse(value),{status:400,message:'invalid_request'});
});

test('loopback HTTP discloses codes only after reauth, then clears cookies and revokes sessions on reset',async t=>{
 const {send,origin,errors}=await boot(t);
 const reg=await send('register',{data:{username:USER,password:PASSWORD}});
 const cookie=pickCookie(reg),other=pickCookie(await send('login',{data:{username:USER,password:PASSWORD}}));
 const authHeaders={cookie};
 assert.equal((await send('recovery/issue-csrf')).status,401);
 assert.equal((await send('recovery/redeem-csrf',{headers:{host:'evil.invalid'}})).status,403);
 assert.equal((await send('recovery/redeem-csrf',{headers:{'sec-fetch-site':'same-site'}})).status,403);
 const issueProof=await send('recovery/issue-csrf',{headers:authHeaders});
 assert.equal(issueProof.data.accountId,reg.data.id);
 const proof=issueProof.data.csrfToken;
 const logoutProof=(await send('session-csrf',{headers:authHeaders})).data.csrfToken;
 assert.notEqual(proof,logoutProof);
 const issueHeaders={cookie,origin,'x-csrf-token':proof};
 const issueData={currentPassword:PASSWORD};
 for(const headers of [{cookie,'x-csrf-token':proof},{...issueHeaders,origin:'http://evil.invalid'},
   {...issueHeaders,cookie:other},{...issueHeaders,'x-csrf-token':logoutProof}])
  assert.equal((await send('recovery/generate',{headers,data:issueData})).status,403);
 assert.equal((await send('recovery/generate',{headers:issueHeaders,data:{...issueData,accountId:7}})).status,400);
 const duplicate=await send('recovery/generate',{headers:issueHeaders,raw:'{"currentPassword":"junk","currentPassword":'+JSON.stringify(PASSWORD)+'}'});
 assert.equal(duplicate.status,400);
 const rejected=await send('recovery/generate',{headers:issueHeaders,data:{currentPassword:'synthetic-wrong-password'}});
 assert.deepEqual(rejected.data,{error:'recovery_denied'});
 const generated=await send('recovery/generate',{data:issueData,headers:issueHeaders});
 assert.equal(generated.status,201);
 assert.equal(generated.headers['cache-control'],'no-store');
 assert.equal(generated.cookies.length,0);
 assert.deepEqual(Object.keys(generated.data),['codes']);
 assert.equal(generated.data.codes.length,10);
 assert.equal((await send('recovery/generate',{headers:issueHeaders})).status,404);
 const guest=await send('recovery/redeem-csrf');
 assert.equal(guest.status,200);assert.equal(guest.headers['cache-control'],'no-store');
 assert.ok(guest.cookies[0].includes('Path=/api/account/recovery; HttpOnly; SameSite=Strict; Max-Age=300'));
 const guestHeaders={cookie:pickCookie(guest),origin,'x-csrf-token':guest.data.csrfToken};
 const data={username:USER,code:generated.data.codes[0],newPassword:NEW_PASSWORD};
 assert.equal((await send('recovery/redeem',{data:{...data,newPassword:'Sn4k-q'},headers:guestHeaders})).status,400);
 assert.equal((await send('recovery/redeem',{data,headers:{cookie:guestHeaders.cookie,'x-csrf-token':guest.data.csrfToken}})).status,403);
 assert.equal((await send('recovery/redeem',{data,headers:{...guestHeaders,'x-csrf-token':proof}})).status,403);
 const unknown=await send('recovery/redeem',{data:{...data,username:'Unknown_One'},headers:guestHeaders});
 const wrong=await send('recovery/redeem',{data:{...data,code:CODE},headers:guestHeaders});
 assert.equal(unknown.status,401);assert.equal(wrong.status,401);
 assert.deepEqual(wrong.data,unknown.data);assert.deepEqual(unknown.data,{error:'recovery_denied'});
 const signed=await send('recovery/redeem',{data,headers:{...guestHeaders,cookie:guestHeaders.cookie+'; '+other}});
 assert.equal(signed.status,409);
 assert.deepEqual(signed.data,{error:'recovery_account_changed'});
 assert.equal(signed.cookies.length,0);
 assert.equal((await send('me',{headers:{cookie:other}})).status,200);
 const result=await send('recovery/redeem',{data,headers:guestHeaders});
 assert.equal(result.status,200);assert.deepEqual(result.data,{ok:true});assert.equal(result.headers['cache-control'],'no-store');
 assert.equal(result.cookies.length,1);
 assert.ok(result.cookies[0].startsWith('snake_recovery_csrf=;'));
 assert.ok(result.cookies[0].includes('Max-Age=0'));
 for(const old of [cookie,other])assert.equal((await send('me',{headers:{cookie:old}})).status,401);
 const replay=await send('recovery/redeem',{data,headers:guestHeaders});
 assert.equal(replay.status,401);assert.deepEqual(replay.data,unknown.data);
 assert.equal((await send('login',{data:{username:USER,password:PASSWORD}})).status,401);
 assert.equal((await send('login',{data:{username:USER,password:NEW_PASSWORD}})).status,200);
 assert.deepEqual(errors,[]);
});

test('guest gates deny remote sockets, expire proofs and jointly bound source and normalized target',async()=>{
 const origin='http://127.0.0.1:8123',host='127.0.0.1:8123';
 let now=1000;
 const attempts=[];
 const route=makeRecoveryHttp({service:{async redeem(input){attempts.push(input.username);return {status:'denied'};}},
  configured:localRecoveryOrigin(true,origin,false),now:()=>now,fail,sessionUser:()=>null,
  reply:(res,status,data,headers)=>Object.assign(res,{status,data,headers}),readBody:async req=>req.body});
 const call=async(path,{ip='127.0.0.1',headers={},body}={})=>{
  const req={method:body?'POST':'GET',headers:{host,...headers},body,socket:{remoteAddress:ip}};
  const res={};
  try{assert.equal(await route(req,res,'/api/account/recovery/'+path),true);return res;}
  catch(error){if(!error.status)throw error;return {status:error.status,data:{error:error.message}};}
 };
 const external=await call('redeem-csrf',{ip:'192.0.2.123'});
 assert.equal(external.status,403);
 const challenge=await call('redeem-csrf');
 const cookie=challenge.headers['Set-Cookie'].split(';')[0];
 const headers={cookie,origin,'x-csrf-token':challenge.data.csrfToken};
 const attempt=(name,ip)=>call('redeem',{ip,headers:{...headers,'x-forwarded-for':'192.0.2.456'},body:{username:name,code:CODE,newPassword:NEW_PASSWORD}});
 for(let i=0;i<6;i++)assert.equal((await attempt(i%2?'case_fold':'CASE_FOLD','127.0.0.2')).status,401);
 const cap=await attempt('Case_Fold','127.0.0.3');
 assert.deepEqual(cap,{status:429,data:{error:'try_later'}});
 assert.equal(attempts.filter(value=>value==='case_fold').length,6);
 for(let i=0;i<6;i++)assert.equal((await attempt('name_'+i,'::ffff:127.0.0.2')).status,401);
 assert.deepEqual(await attempt('another_name','127.0.0.2'),cap);
 assert.equal((await attempt('another_name','127.0.0.3')).status,401);
 now+=301_000;
 assert.deepEqual(await attempt('expired_test','127.0.0.3'),{status:403,data:{error:'csrf_rejected'}});
});
