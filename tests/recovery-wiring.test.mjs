import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer as reserve} from 'node:net';
import {once} from 'node:events';
import {makeUnifiedServer} from '../server.mjs';
import {createAccounts} from '../accounts/accounts.mjs';
import {makeRecoveryBridgeClient} from '../accounts/recovery-bridge-client.mjs';

const PASSWORD='synthetic-recovery-original',NEW_PASSWORD='synthetic-recovery-next';
const ISSUE_MODULES=['recovery-bridge.mjs','recovery-bridge-client.mjs','recovery-ui.mjs'];

async function bind(t,config={}){
 const slot=reserve();slot.listen(0,'127.0.0.1');await once(slot,'listening');
 const port=slot.address().port;await new Promise(resolve=>slot.close(resolve));
 const origin='http://127.0.0.1:'+port;
 const app=makeUnifiedServer({publicOrigin:origin,...config});
 app.listen(port,'127.0.0.1');await once(app,'listening');t.after(()=>app.stop());
 const request=(path,{body,cookie,proof}={})=>fetch(origin+path,{
  method:body===undefined?'GET':'POST',signal:AbortSignal.timeout(6000),
  headers:{...(body===undefined?{}:{'content-type':'application/json',origin}),...(cookie?{cookie}:{}),...(proof?{'x-csrf-token':proof}:{})},
  body:body===undefined?undefined:JSON.stringify(body)
 });
 return request;
}
const cookie=r=>r.headers.getSetCookie()[0].split(';',1)[0];

test('recovery UI assets/API remain absent by default and for an injected account adapter',async t=>{
 assert.throws(()=>makeUnifiedServer({recoveryEnabled:true}),/recovery_loopback_origin_required/);
 for(const config of [{},{accounts:createAccounts(),recoveryEnabled:true}]){
  const request=await bind(t,config);
  assert.doesNotMatch(await (await request('/profile?data-account-recovery-ui=1')).text(),/data-account-recovery-ui/);
  for(const name of ISSUE_MODULES)assert.equal((await request('/'+name)).status,404);
  assert.equal((await request('/api/account/recovery/redeem-csrf')).status,404);
 }
});

test('direct loopback serves opt-in modules and exact proof; a late guest reset does not clear unrelated login',async t=>{
 const committed=Promise.withResolvers(),release=Promise.withResolvers();
 let hold=false;
 const request=await bind(t,{recoveryEnabled:true,sessionRevocationEnabled:true,requestGate(req,res,url){
  if(hold&&req.method==='POST'&&url.pathname==='/api/account/recovery/redeem'){
   hold=false;
   const finish=res.end.bind(res);
   res.end=(...parts)=>{committed.resolve();void release.promise.then(()=>finish(...parts));return res;};
  }
  return false;
 }});
 try{
  const profile=await (await request('/profile?embed=1')).text();
  assert.match(profile,/data-account-recovery-ui/);
  assert.match(profile,/data-session-revocation-ui/);
  assert.match(profile,/src="\/recovery-bridge.mjs"/);
  for(const name of ISSUE_MODULES){
   const asset=await request('/'+name);
   assert.equal(asset.status,200);assert.equal(asset.headers.get('cache-control'),'no-store');
   assert.match(asset.headers.get('content-type'),/^text\/javascript/);
  }
  const register=async username=>{
   const res=await request('/api/account/register',{body:{username,password:PASSWORD}});
   assert.equal(res.status,201);return {id:(await res.json()).id,cookie:cookie(res)};
  };
  const lost=await register('Local_Lost'),unrelated=await register('Local_Unrelated');
  const bootstrap=await request('/api/account/recovery/issue-csrf',{cookie:lost.cookie});
  const proof=await bootstrap.json();
  assert.equal(proof.accountId,lost.id);
  const mismatch=await request('/api/account/recovery/generate',{cookie:unrelated.cookie,proof:proof.csrfToken,body:{currentPassword:PASSWORD}});
  assert.equal(mismatch.status,403);
  const issued=await request('/api/account/recovery/generate',{cookie:lost.cookie,proof:proof.csrfToken,body:{currentPassword:PASSWORD}});
  assert.equal(issued.status,201);
  const code=(await issued.json()).codes[0];
  const guest=await request('/api/account/recovery/redeem-csrf');
  const guestCookie=cookie(guest),guestProof=(await guest.json()).csrfToken;
  const body={username:'Local_Lost',code,newPassword:NEW_PASSWORD};
  const signed=await request('/api/account/recovery/redeem',{cookie:guestCookie+'; '+unrelated.cookie,proof:guestProof,body});
  assert.equal(signed.status,409);
  assert.deepEqual(signed.headers.getSetCookie(),[]);
  hold=true;
  const pending=request('/api/account/recovery/redeem',{cookie:guestCookie,proof:guestProof,body});
  await Promise.race([committed.promise,pending.then(()=>assert.fail('expected a delayed guest response'))]);
  const login=await request('/api/account/login',{body:{username:'Local_Unrelated',password:PASSWORD}});
  assert.equal(login.status,200);const loggedIn=cookie(login);
  release.resolve();
  const receipt=await pending;
  assert.equal(receipt.status,200);assert.deepEqual(await receipt.json(),{ok:true});
  assert.equal(receipt.headers.getSetCookie().length,1);
  assert.match(receipt.headers.getSetCookie()[0],/^snake_recovery_csrf=;/);
  assert.equal((await request('/api/account/me',{cookie:loggedIn})).status,200);
  assert.equal((await request('/api/account/me',{cookie:lost.cookie})).status,401);
 }finally{release.resolve();}
});

test('bridge maps exact fields and suppresses writes/disclosure after account or session changes',async()=>{
 const token='a'.repeat(64),otherToken='b'.repeat(64);
 const successfulCodes=Array.from({length:10},(_,i)=>'test-only-code-'+i);
 const init={accountId:7,epoch:1};let state=init;
 const make=(script)=>{
  let i=0;const calls=[];
  const client=makeRecoveryBridgeClient({readPanelIdentity:()=>state,fetch:async(url,options)=>{
   calls.push({url,options});
   const step=script[i++];assert.ok(step,'unexpected retry');
   if(step.change)state=step.change;
   return new Response(JSON.stringify(step.body),{status:step.status});
  }});
  return {client,calls};
 };
 let h=make([{status:200,body:{accountId:8,csrfToken:token}}]);
 assert.deepEqual(await h.client.issue({currentPassword:PASSWORD}),{status:'denied'});
 assert.equal(h.calls.length,1);
 h=make([{status:200,body:{accountId:7,csrfToken:token}},
   {status:201,body:{codes:successfulCodes}},{status:200,body:{accountId:7,csrfToken:otherToken}}]);
 await assert.rejects(h.client.issue({currentPassword:PASSWORD}),/recovery_receipt_unconfirmed/);
 assert.equal(h.calls.length,3);
 h=make([{status:200,body:{accountId:7,csrfToken:token},change:{accountId:7,epoch:2}}]);
 assert.deepEqual(await h.client.issue({currentPassword:PASSWORD}),{status:'denied'});assert.equal(h.calls.length,1);
 state=init;
 h=make([{status:200,body:{accountId:7,csrfToken:token}},
   {status:201,body:{codes:successfulCodes}},{status:200,body:{accountId:7,csrfToken:token}}]);
 assert.deepEqual(await h.client.issue({currentPassword:PASSWORD}),{status:'issued',codes:successfulCodes});
 assert.equal(h.calls[1].url,'/api/account/recovery/generate');
 assert.deepEqual(JSON.parse(h.calls[1].options.body),{currentPassword:PASSWORD});
 assert.equal(h.calls[1].options.headers['X-CSRF-Token'],token);
 assert.ok(h.calls.every(call=>call.options.credentials==='same-origin'&&call.options.mode==='same-origin'&&call.options.cache==='no-store'&&call.options.redirect==='error'));
 state={accountId:null,epoch:3};
 h=make([{status:200,body:{csrfToken:token}},{status:200,body:{ok:true}}]);
 const guest={username:'Local_Lost',code:'a'.repeat(32),newPassword:NEW_PASSWORD};
 assert.deepEqual(await h.client.redeem({...guest,unexpected:true}),{status:'changed'});
 assert.deepEqual(h.calls.map(row=>row.url),['/api/account/recovery/redeem-csrf','/api/account/recovery/redeem']);
 assert.deepEqual(JSON.parse(h.calls[1].options.body),guest);
});
