import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeUnifiedServer} from '../server.mjs';

async function local(t,config={}){
 const app=makeUnifiedServer(config);
 t.after(()=>app.stop());
 const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
 const origin='http://127.0.0.1:'+app.address().port;
 const call=async(path,{actor=null,body,expected=200,extra={}}={})=>{
   const headers={...(actor?{Cookie:actor.cookie}:{})};
   if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json',
    ...(actor?{'X-Snake-Account-Id':String(actor.id)}:{})});
   const r=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{...headers,...extra},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
   assert.equal(r.status,expected,path);
   return {row:(r.headers.get('content-type')||'').includes('json')?await r.json():await r.text(),
    cookie:r.headers.getSetCookie()?.[0]?.split(';')[0]};
 };
 return {origin,call};
}
test('local clan team play requires its own separate opt-in and does not change standard clan challenges',async t=>{
 assert.throws(()=>makeUnifiedServer({localClanTeamPlay:true}),/clan_team_play_requires_owned_loopback_sqlite/);
 const plain=await local(t,{localClans:true,localClanScrimmage:true});
 assert.doesNotMatch((await plain.call('/')).row,/id="clan-team-play"/);
 await plain.call('/clan-play/status',{expected:404});
 const enabled=await local(t,{localClans:true,localClanScrimmage:true,localClanTeamPlay:true});
 assert.match((await enabled.call('/')).row,/id="clan-team-play"/);
 assert.deepEqual((await enabled.call('/clan-play/status')).row,{state:'guest',accountId:null});
 await enabled.call('/clan-play/live',{expected:401});
 await enabled.call('/clan-play/status',{extra:{Forwarded:'proto=http'},expected:404});
 assert.doesNotMatch((await enabled.call('/',{extra:{Forwarded:'proto=http'}})).row,/id="clan-team-play"/);
});
test('a saved clan nomination is not team authority after the member leaves and rejoins at the same clock',async t=>{
 const active={localClans:true,localClanScrimmage:true,localClanTeamPlay:true,now:()=>1700000000000,
  localClanTeamOptions:{wallNow:()=>1700000000000,makeSeed:()=>819}};
 const {call}=await local(t,active);
 async function register(username){
  const r=await call('/api/account/register',{body:{username,password:'synthetic-local-team'},expected:201});
  return {username,id:r.row.id,cookie:r.cookie};
 }
 const clan=(suffix,actor,body,expected=200)=>call('/api/account/clan'+suffix,{actor,body,expected});
 const [a,b,c,d,outsider]=await Promise.all(
  ['TestTeamOne','TestMateOne','TestTeamTwo','TestMateTwo','TestOutsider'].map(register)
 );
 async function invite(owner,member){
  await clan('/invite',owner,{username:member.username});
  const invitations=(await clan('',member)).row.invites;
  assert.equal(invitations.length,1);
  await clan('/accept',member,{id:invitations[0].id});
 }
 await clan('',a,{name:'Northern Hall',tag:'NH'},201);
 await clan('',c,{name:'Southern Hall',tag:'SH'},201);
 await invite(a,b);await invite(c,d);
 const start=(await clan('/challenges',a,{opponentTag:'SH',first:a.username,second:b.username},201)).row.challenge;
 await clan('/challenges/accept',c,{id:start.id,first:c.username,second:d.username});
 const status=async actor=>(await call('/clan-play/status',{actor})).row;
 assert.equal((await status(outsider)).state,'no_match');
 assert.equal((await status(a)).readyCount,0);
 assert.equal((await call('/clan-play/ready',{actor:a,body:{challengeId:start.id}})).row.myReady,true);
 await clan('/leave',b,{tag:'NH'});await invite(a,b);
 assert.equal((await status(b)).state,'no_match');
 assert.equal((await status(c)).state,'no_match');
 // A fresh challenge can replace the outdated frozen roster; it does not
 // inherit the previous challenge's account consent.
 await clan('/challenges/cancel',a,{id:start.id});
 const next=(await clan('/challenges',a,{opponentTag:'SH',first:a.username,second:b.username},201)).row.challenge;
 await clan('/challenges/accept',c,{id:next.id,first:c.username,second:d.username});
 assert.notEqual(start.id,next.id);
 assert.equal((await status(a)).readyCount,0);
 for(const actor of [a,b,c,d,outsider])assert.equal((await call('/api/account/me',{actor})).row.balance,100);
});
