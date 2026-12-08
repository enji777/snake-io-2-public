import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {addPlayer,makeRoom,snapshot,step} from '../game.mjs';
import {createRound,startRound} from '../round.mjs';
import {makeUnifiedServer} from '../../server.mjs';

const regularBounds={width:1024,height:704};
const largeBounds={width:1536,height:1056};
const wideHeaders={'X-Snake-Wide-Training':'1'};

test('wide training has its own bounds and starting pellet density; standard games retain their geometry',()=>{
 const normal=makeRoom('NORMAL','night',false,true);
 const training=makeRoom('SMALLR','night',true);
 const wide=makeRoom('LARGER','night',true,true);
 for(const room of [normal,training]){
  assert.deepEqual(snapshot(room).world,regularBounds);
  assert.equal(snapshot(room).food.length,35);
 }
 assert.deepEqual(snapshot(wide).world,largeBounds);
 assert.equal(snapshot(wide).food.length,79);
 const p=addPlayer(wide,'Own fixture player');
 p.streams.add(1);
 wide.round=createRound();
 assert.equal(startRound(wide,p,25),'ok');
 assert.deepEqual(snapshot(wide).world,largeBounds);
 assert.equal(snapshot(wide).food.length,79);
 assert.equal(wide.bots.size,2);
 wide.bots.clear();
 Object.assign(p,{x:1100,y:800,turn:0,heading:0,shield:0});
 step(wide);
 assert.ok(p.x>1100&&p.alive,'ordinary movement crosses the former boundary in the larger map');
 Object.assign(p,{x:1527,y:800,turn:0,heading:0});
 step(wide);
 assert.equal(p.alive,false,'the new actual outer wall still eliminates the snake');
});

async function boot(t,config={}){
 const app=makeUnifiedServer({dbPath:':memory:',...config});
 const pending=once(app,'listening');app.listen(0,'127.0.0.1');await pending;
 t.after(()=>app.stop());
 const origin='http://127.0.0.1:'+app.address().port;
 const call=(path,{body,cookie,headers={}}={})=>fetch(origin+path,{
  method:body!==undefined?'POST':'GET',signal:AbortSignal.timeout(6500),
  headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...headers,...(cookie?{cookie}:{})},
  body:body===undefined?undefined:JSON.stringify(body)
 });
 const startRoom=(body,withWide=true)=>call('/room',{body,headers:withWide?wideHeaders:{}});
 return {call,startRoom,origin};
}

test('wide mode is opt-in and does not add a visible entry or accept wide rooms by default',async t=>{
 for(const options of [{},{privateWideTraining:true,temporaryAccounts:true},
  {privateWideTraining:true,secureCookies:true},{privateWideTraining:true,privateSnapshotWireV2:true}]){
  const app=await boot(t,options);
  assert.doesNotMatch(await (await app.call('/')).text(),/id="wide-training"/);
  const reject=await app.startRoom({mode:'training',practice:'wide'});
  assert.equal(reject.status,400);
  assert.deepEqual(await reject.json(),{error:'invalid_practice'});
 }
});

test('wide test creates only a solo plain training seat and normal rooms retain their original admission',async t=>{
 const app=await boot(t,{privateWideTraining:true});
 assert.match(await (await app.call('/')).text(),/id="wide-training"/);
 for(const data of [{mode:'timed',practice:'wide'},{mode:'quick',practice:'wide'},
  {mode:'sandbox',practice:'wide'},{mode:'training',practice:'wide',code:'ABCDEF'}]){
  assert.equal((await app.startRoom(data)).status,400);
 }
 assert.equal((await app.startRoom({mode:'training',practice:'wide'},false)).status,400);
 const one=await app.startRoom({mode:'training',practice:'wide'});
 assert.equal(one.status,201);
 const wide=await one.json();
 assert.equal(wide.mode,'timed');
 assert.equal(wide.training,true);
 assert.equal(wide.wideTraining,true);
 assert.equal((await app.startRoom({code:wide.room})).status,404);
 const ordinary=await app.startRoom({mode:'timed'},false);
 assert.equal(ordinary.status,201);
 assert.equal((await ordinary.json()).wideTraining,undefined);
 const ctrl=new AbortController();t.after(()=>ctrl.abort());
 const path='/room/'+wide.room+'/stream';
 const stream=await fetch(app.origin+path,{headers:{...wideHeaders,authorization:'Bearer '+wide.token},signal:ctrl.signal});
 assert.equal(stream.status,200);
 const reader=stream.body.getReader(),dec=new TextDecoder();
 let text='';
 while(!text.includes('event: snapshot\n')){
  const {done,value}=await reader.read();
  assert.equal(done,false);text+=dec.decode(value,{stream:true});
 }
 while(!text.split('event: snapshot\n')[1].includes('\n\n')){
  const {done,value}=await reader.read();
  assert.equal(done,false);text+=dec.decode(value,{stream:true});
 }
 const packet=JSON.parse(text.split('event: snapshot\ndata: ')[1].split('\n\n')[0]);
 assert.deepEqual(packet.world,largeBounds);
 assert.equal(packet.food.length,79);
 assert.equal(packet.players.filter(p=>p.bot).length,2);
 ctrl.abort();
});

test('signed-in wide training completes without coins or match history',async t=>{
 const app=await boot(t,{privateWideTraining:true,roundOptions:{seconds:.48,countdown:.16}});
 const reg=await app.call('/api/account/register',{body:{username:'WideTestPilot',password:'local-wide-fixture-pass'}});
 assert.equal(reg.status,201);
 const cookie=reg.headers.getSetCookie()[0].split(';')[0];
 const created=await app.call('/room',{body:{mode:'training',practice:'wide'},headers:wideHeaders,cookie});
 assert.equal(created.status,201);const actor=await created.json();
 const headers={...wideHeaders,authorization:'Bearer '+actor.token};
 const ctrl=new AbortController();t.after(()=>ctrl.abort());
 const stream=await fetch(app.origin+'/room/'+actor.room+'/stream',{
  headers,signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(6500)])});
 assert.equal(stream.status,200);
 const reader=stream.body.getReader(),dec=new TextDecoder();
 const begin=await app.call('/room/'+actor.room+'/start-round',{body:{},headers});
 assert.equal(begin.status,200);
 let text='',final;
 for(;!final;){
  const n=text.indexOf('\n\n');
  if(n<0){
   const {done,value}=await reader.read();assert.equal(done,false);text+=dec.decode(value,{stream:true});continue;
  }
  const msg=text.slice(0,n);text=text.slice(n+2);
  if(!msg.startsWith('event: snapshot\ndata: '))continue;
  const frame=JSON.parse(msg.slice('event: snapshot\ndata: '.length));
  if(frame.round?.phase==='finished')final=frame;
 }
 assert.deepEqual(final.world,largeBounds);
 assert.equal(final.round.training,true);
 assert.equal(final.round.ranking.length,3);
 const profile=await (await app.call('/api/account/me',{cookie})).json();
 assert.equal(profile.balance,100);assert.deepEqual(profile.recentMatches,[]);
 assert.deepEqual(await (await app.call('/api/account/history',{cookie})).json(),{matches:[],nextCursor:null});
 ctrl.abort();
});
