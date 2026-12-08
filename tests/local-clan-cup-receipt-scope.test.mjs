import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeUnifiedServer} from '../server.mjs';

const pass='temporary-cup-scope-test';
const flags={localClans:true,localClanScrimmage:true,localClanTeamPlay:true,
 localClanTeamHistory:true,localClanCup:true};
const tags=['RCP1','RCP2','RCP3','RCP4'];
const names=tags.flatMap((_,i)=>[`ReceiptCaptain${i+1}`,`ReceiptMember${i+1}`]);

async function launch(dbPath,extra={}){
 const app=makeUnifiedServer({...flags,...extra,dbPath});
 try{
  const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
 }catch(error){await app.stop();throw error;}
 const origin='http://127.0.0.1:'+app.address().port;
 const call=async(path,{actor=null,body,expected=200}={})=>{
  const headers={...(actor?{Cookie:actor.cookie,'X-Snake-Account-Id':String(actor.id)}:{})};
  if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json'});
  const r=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers,
   body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
  assert.equal(r.status,expected,path);
  return {row:(r.headers.get('content-type')||'').includes('json')?await r.json():await r.text(),
   cookie:r.headers.getSetCookie()?.[0]?.split(';')[0]};
 };
 return {call,stop:()=>app.stop()};
}

async function auth(call,username,action='register'){
 const reply=await call('/api/account/'+action,{
  body:{username,password:pass},expected:action==='register'?201:200});
 assert.ok(reply.cookie&&Number.isSafeInteger(reply.row.id));
 return {username,id:reply.row.id,cookie:reply.cookie};
}

const clan=(call,suffix,actor,body,expected=200)=>call('/api/account/clan'+suffix,{actor,body,expected});
const cup=async(call,actor)=>(await call('/clan-cup/status',{actor})).row;

async function unavailableReceiptPaths(call,captain){
 // These normal same-origin requests must stay unmapped, not become application writes.
 for(const path of ['/clan-cup/bind','/clan-cup/result']){
  await call(path,{body:{},expected:404});
  await call(path,{actor:captain,body:{},expected:404});
 }
}

async function joinClan(call,tag,captain,member){
 await clan(call,'',captain,{name:'Receipt Fixture '+tag,tag},201);
 await clan(call,'/invite',captain,{username:member.username});
 const {invites}=(await clan(call,'',member)).row;
 assert.equal(invites.length,1);
 await clan(call,'/accept',member,{id:invites[0].id});
}

const wallet=async(call,actor)=>{
 const {balance,recentMatches}=(await call('/api/account/me',{actor})).row;
 return {balance,recentMatches};
};

test('friendly match between cup semifinal clans and ordinary HTTP cannot change cup receipts, even across restart',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-cup-receipt-scope-'));
 const db=join(folder,'accounts.sqlite');
 let current;
 try{
  current=await launch(db);
  let {call}=current;
  const actors=[];
  for(const name of names)actors.push(await auth(call,name));
  const baseline=await Promise.all(actors.map(a=>wallet(call,a)));
  for(const [i,tag] of tags.entries()){
   const [captain,member]=actors.slice(2*i,2*i+2);
   await joinClan(call,tag,captain,member);
   await call('/clan-cup/register',{actor:captain,body:{teammate:member.username}});
  }
  const enrolled=await Promise.all(actors.map(a=>cup(call,a)));
  assert.equal(enrolled[0].state,'bracket');
  assert.equal(enrolled[0].registered,4);
  assert.match(JSON.stringify(enrolled[0].bracket[0]),/RCP1/);
  assert.match(JSON.stringify(enrolled[0].bracket[0]),/RCP4/);
  const a=actors[0],b=actors[1],c=actors[6],d=actors[7];
  await unavailableReceiptPaths(call,a);

  // The clans happen to be scheduled opponents, but this is the ordinary
  // friendly challenge route, not a cup invitation or a trusted match binding.
  const proposal=(await clan(call,'/challenges',a,{
   opponentTag:tags[3],first:a.username,second:b.username},201)).row.challenge;
  assert.equal(proposal.state,'pending');
  const confirmed=(await clan(call,'/challenges/accept',c,{
   id:proposal.id,first:c.username,second:d.username})).row.challenge;
  assert.equal(confirmed.state,'ready');
  assert.deepEqual(await Promise.all(actors.map(p=>cup(call,p))),enrolled);

  let running;
  for(const actor of [a,b,c,d]){
   running=(await call('/clan-play/ready',{actor,body:{challengeId:proposal.id}})).row;
  }
  if(running.state==='settling'){
   // The real store may commit the beginning asynchronously; no injected time or simulated outcome.
   for(let i=0;i<30&&running.state==='settling';i++){
    await new Promise(resolve=>setTimeout(resolve,10));
    running=(await call('/clan-play/status',{actor:d})).row;
   }
  }
  assert.equal(running.state,'running');
  assert.equal(running.challengeId,proposal.id);
  assert.match(running.matchId,/^clan_[a-f0-9]{64}$/);
  await unavailableReceiptPaths(call,a);
  assert.deepEqual(await Promise.all(actors.map(p=>cup(call,p))),enrolled);
  assert.deepEqual(await Promise.all(actors.map(p=>wallet(call,p))),baseline);

  await current.stop();current=null;
  current=await launch(db);
  ({call}=current);
  const relog=[];
  for(const name of names)relog.push(await auth(call,name,'login'));
  await unavailableReceiptPaths(call,relog[0]);
  assert.deepEqual(await Promise.all(relog.map(p=>cup(call,p))),enrolled);
  assert.deepEqual(await Promise.all(relog.map(p=>wallet(call,p))),baseline);
 }finally{await current?.stop();await rm(folder,{recursive:true,force:true});}
});

test('one local cup replay takes both new captain consents and four new ready actions after abort',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-cup-replay-http-')),db=join(folder,'accounts.sqlite');
 const opt={localClanCupConsent:true,localClanCupPlay:true,localClanCupReplay:true};
 let current;
 try{
  current=await launch(db,opt);
  let {call}=current;
  let actors=[];
  for(const name of names)actors.push(await auth(call,name));
  for(const [i,tag] of tags.entries()){
   const [captain,member]=actors.slice(2*i,2*i+2);
   await joinClan(call,tag,captain,member);
   await call('/clan-cup/register',{actor:captain,body:{teammate:member.username}});
  }
  const baseline=await Promise.all(actors.map(a=>wallet(call,a)));
  const group=()=>[actors[0],actors[1],actors[6],actors[7]];
  const proposal=async()=>{
   const [a,b,c,d]=group();
   const {challenge}= (await clan(call,'/challenges',a,{
    opponentTag:tags[3],first:a.username,second:b.username},201)).row;
   assert.equal((await clan(call,'/challenges/accept',c,{id:challenge.id,first:c.username,second:d.username})).row.challenge.state,'ready');
   return challenge.id;
  };
  const consent=(actor,challengeId,expected=200)=>call('/clan-cup/consent',{
   actor,body:{game:1,challengeId},expected});
  const ready=(actor,challengeId)=>call('/clan-play/ready',{actor,body:{challengeId,cupGame:1}});
  const status=async actor=>(await call('/clan-play/status',{actor})).row;
  const wait=async(actor,expected)=>{
   for(let i=0;i<35;i++){
    const state=await status(actor);
    if(state.state===expected)return state;
    await new Promise(resolve=>setTimeout(resolve,10));
   }
   return status(actor);
  };
  const first=await proposal();
  for(const captain of [actors[0],actors[6]])await consent(captain,first);
  for(const a of group())await ready(a,first);
  const started=await wait(actors[0],'running');
  assert.equal(started.state,'running');assert.equal(started.cupGame,1);
  await current.stop();current=null;
  current=await launch(db,opt);({call}=current);
  actors=[];for(const name of names)actors.push(await auth(call,name,'login'));
  const [a,b,c,d]=group();
  const old=(await call('/clan-play/history',{actor:a})).row.match;
  assert.equal(old.state,'aborted');assert.equal(old.matchId,started.matchId);assert.equal(old.cupGame,1);
  assert.equal((await status(a)).state,'aborted');
  assert.equal((await call('/clan-cup/progress',{actor:actors[2]})).row.rounds[0].state,'aborted');
  await clan(call,'/challenges/cancel',a,{id:first});
  const replay=await proposal();
  assert.notEqual(replay,first);
  assert.equal((await call('/clan-cup/consent',{actor:a})).row.consent.status,'none');
  await consent(a,first,409);
  assert.equal((await consent(a,replay)).row.consent.status,'one');
  assert.equal((await status(a)).challengeId,first);
  await consent(b,replay,403);
  assert.equal((await consent(c,replay)).row.consent.status,'both');
  const fresh=await status(a);
  assert.equal(fresh.state,'ready_check');assert.equal(fresh.cupGame,1);
  assert.equal(fresh.challengeId,replay);assert.equal(fresh.readyCount,0);
  for(const actor of [a,b,c])await ready(actor,replay);
  assert.equal((await status(a)).readyCount,3);
  await ready(d,replay);
  const second=await wait(a,'running');
  assert.equal(second.state,'running');assert.equal(second.challengeId,replay);
  assert.notEqual(second.matchId,started.matchId);
  assert.deepEqual(await Promise.all(actors.map(x=>wallet(call,x))),baseline);
 }finally{await current?.stop();await rm(folder,{recursive:true,force:true});}
});

test('exact round deadline refuses stale start without awarding an idle semifinal',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-cup-deadline-http-')),db=join(folder,'accounts.sqlite');
 const seededAt=Date.now();let now=seededAt;
 const option={localClanCupConsent:true,localClanCupPlay:true,localClanCupReplay:true,localClanCupDeadline:true,
   now:()=>now,localClanTeamOptions:{wallNow:()=>now}};
 let server;
 try{
  server=await launch(db,option);
  const {call}=server;
  const actors=[];
  for(const name of names)actors.push(await auth(call,name));
  for(const [i,tag] of tags.entries()){
   const [captain,member]=actors.slice(2*i,2*i+2);
   await joinClan(call,tag,captain,member);
   await call('/clan-cup/register',{actor:captain,body:{teammate:member.username}});
  }
  const [a,b,c,d]=[actors[0],actors[1],actors[6],actors[7]];
  const read=async()=>(await call('/clan-cup/progress',{actor:actors[2]})).row.rounds;
  const first=await read();
  const end=seededAt+86_400_000;
  assert.equal(first[0].deadlineAt,end);
  assert.equal(first[1].deadlineAt,end);
  assert.equal(first[2].deadlineAt,undefined);
  now=end-10_000;
  const {challenge}= (await clan(call,'/challenges',a,{
   opponentTag:tags[3],first:a.username,second:b.username},201)).row;
  await clan(call,'/challenges/accept',c,{id:challenge.id,first:c.username,second:d.username});
  const data={game:1,challengeId:challenge.id};
  for(const captain of [a,c])await call('/clan-cup/consent',{actor:captain,body:data});
  for(const player of [a,b,c])await call('/clan-play/ready',{actor:player,body:{challengeId:data.challengeId,cupGame:1}});
  assert.equal((await call('/clan-play/status',{actor:a})).row.readyCount,3);
  const [e,f,g,h]=actors.slice(2,6);
  const second=(await clan(call,'/challenges',e,{opponentTag:tags[2],first:e.username,second:f.username},201)).row.challenge;
  await clan(call,'/challenges/accept',g,{id:second.id,first:g.username,second:h.username});
  for(const captain of [e,g])await call('/clan-cup/consent',{actor:captain,body:{game:2,challengeId:second.id}});
  let timely;
  for(const player of [e,f,g,h])timely=(await call('/clan-play/ready',{actor:player,body:{challengeId:second.id,cupGame:2}})).row;
  assert.equal(timely.state,'running');
  now=end;
  assert.equal((await call('/clan-cup/consent',{actor:a})).row.consent,null);
  await call('/clan-cup/consent',{actor:a,body:data,expected:409});
  assert.notEqual((await call('/clan-play/ready',{actor:d,body:{challengeId:data.challengeId,cupGame:1}})).row.state,'running');
  assert.notEqual((await call('/clan-play/ready',{actor:d,body:{challengeId:data.challengeId}})).row.state,'running');
  const after=await read();
  assert.equal(after[0].expired,true);assert.equal(after[0].winnerTag,null);
  assert.equal(after[1].state,'running');assert.equal(after[1].expired,false);
  assert.equal((await call('/clan-play/status',{actor:e})).row.matchId,timely.matchId);
  assert.deepEqual(after[2].teams,[null,null]);
  assert.equal((await call('/clan-play/history',{actor:a})).row.match,null);
 }finally{await server?.stop();await rm(folder,{recursive:true,force:true});}
});

test('captain withdrawal closes the exact unstarted cup challenge and survives restart',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-cup-withdraw-http-')),db=join(folder,'accounts.sqlite');
 const opt={localClanCupConsent:true,localClanCupPlay:true,localClanCupReplay:true,localClanCupDeadline:true,localClanCupWithdraw:true};
 let current;
 try{
  current=await launch(db,opt);
  let {call}=current;
  let actors=[];
  for(const name of names)actors.push(await auth(call,name));
  for(const [i,tag] of tags.entries()){
   const [captain,member]=actors.slice(2*i,2*i+2);
   await joinClan(call,tag,captain,member);
   await call('/clan-cup/register',{actor:captain,body:{teammate:member.username}});
  }
  const players=()=>[actors[0],actors[1],actors[6],actors[7]];
  const propose=async()=>{
   const [a,b,c,d]=players();
   const {challenge}=(await clan(call,'/challenges',a,{
    opponentTag:tags[3],first:a.username,second:b.username},201)).row;
   await clan(call,'/challenges/accept',c,{id:challenge.id,first:c.username,second:d.username});
   return challenge.id;
  };
  const captain=(p,body,route='consent',expected=200)=>call('/clan-cup/'+route,{actor:p,body,expected});
  const ready=(p,body)=>call('/clan-play/ready',{actor:p,body});
  const first=await propose(),old={game:1,challengeId:first};
  let [a,b,c,d]=players();
  await captain(a,old);await captain(c,old);
  for(const p of [a,b,c])await ready(p,{challengeId:first,cupGame:1});
  await captain(b,old,'withdraw',403);
  assert.equal((await captain(a,old,'withdraw')).row.consent,null);
  assert.equal((await captain(a,old,'withdraw')).row.consent,null);
  await captain(c,old,'consent',409);
  assert.notEqual((await ready(d,{challengeId:first,cupGame:1})).row.state,'running');
  assert.notEqual((await ready(d,{challengeId:first})).row.state,'running');
  await current.stop();current=null;
  current=await launch(db,opt);({call}=current);
  actors=[];for(const name of names)actors.push(await auth(call,name,'login'));
  [a,b,c,d]=players();
  assert.equal((await call('/clan-cup/consent',{actor:a})).row.consent,null);
  assert.equal((await call('/clan-play/history',{actor:a})).row.match,null);
  await captain(a,old,'consent',409);
  await clan(call,'/challenges/cancel',a,{id:first});
  const fresh=await propose(),body={game:1,challengeId:fresh};
  assert.notEqual(fresh,first);
  await captain(a,body);await captain(c,body);
  const status=(await call('/clan-play/status',{actor:a})).row;
  assert.equal(status.readyCount,0);assert.equal(status.challengeId,fresh);
  let live;for(const p of [a,b,c,d])live=(await ready(p,{challengeId:fresh,cupGame:1})).row;
  assert.equal(live.state,'running');
  await captain(a,body,'withdraw',409);
  assert.equal((await call('/clan-play/status',{actor:a})).row.matchId,live.matchId);
 }finally{await current?.stop();await rm(folder,{recursive:true,force:true});}
});

test('cup draft preselects only the exact bracket opponent and sends on a separate captain action',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-cup-draft-http-')),db=join(folder,'accounts.sqlite');
 const opt={localClanCupConsent:true,localClanCupPlay:true,localClanCupReplay:true,localClanCupDeadline:true,
  localClanCupWithdraw:true,localClanCupDraft:true};
 let app;
 try{
  app=await launch(db,opt);
  const {call}=app,actors=[];
  for(const name of names)actors.push(await auth(call,name));
  for(const [i,tag] of tags.entries()){
   const [captain,member]=actors.slice(2*i,2*i+2);
   await joinClan(call,tag,captain,member);
   await call('/clan-cup/register',{actor:captain,body:{teammate:member.username}});
  }
  const [a,b,c]=[actors[0],actors[1],actors[6]];
  const read=async actor=>(await call('/clan-cup/draft',{actor})).row.draft;
  await call('/clan-cup/draft',{expected:401});
  assert.equal(await read(b),null);
  const draft=await read(a);
  assert.deepEqual(draft,{game:1,opponentTag:tags[3],captain:a.username,teammate:b.username});
  assert.equal((await clan(call,'/challenges',a)).row.challenge,null);
  const send=(actor,opponentTag,expected)=>call('/clan-cup/draft/send',{
   actor,body:{game:'1',opponentTag},expected});
  await send(a,tags[2],409);
  await send(b,tags[3],409);
  const sent=(await send(a,tags[3],201)).row;
  assert.equal(sent.challenge.state,'pending');
  assert.equal(sent.challenge.opponentTag,tags[3]);
  assert.deepEqual(sent.challenge.ownRoster,[a.username,b.username]);
  assert.equal((await clan(call,'/challenges',c)).row.challenge.id,sent.challenge.id);
  assert.equal(await read(a),null);
  await send(a,tags[3],409);
  assert.equal((await call('/clan-play/history',{actor:a})).row.match,null);
 }finally{await app?.stop();await rm(folder,{recursive:true,force:true});}
});
