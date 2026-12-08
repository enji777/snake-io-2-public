import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import {createAccounts} from './accounts.mjs';
import {makeMatchHistoryPager} from './match-history-cursor.mjs';

const route='/api/account/history';
const recent=(id,time,arena)=>({position:{id,time},match:{time,arena}});

test('history cursor is opaque and bound to account and selected arena, not just sort position',()=>{
 const pager=makeMatchHistoryPager();
 const rows=Array.from({length:21},(_,i)=>recent('match-abcd-'+i,42-i,'ice'));
 const filtered=pager.page(1,rows,'ice');
 const unfiltered=pager.page(1,rows);
 for(const [suffix,token,account] of [
  ['?arena=night&before=',filtered.nextCursor,1],['?before=',filtered.nextCursor,1],
  ['?arena=ice&before=',unfiltered.nextCursor,1],['?arena=ice&before=',filtered.nextCursor,2],
 ])assert.throws(()=>pager.read(route+suffix+token,account),/invalid_history_cursor/);
 assert.deepEqual(pager.read(route+'?arena=ice&before='+filtered.nextCursor,1),
  {arena:'ice',before:rows[19].position});
 assert.deepEqual(pager.read(route+'?before='+unfiltered.nextCursor,1),
  {arena:null,before:rows[19].position});
 assert.deepEqual(pager.read(route+'?arena=night',1),{arena:'night',before:null});
 assert.deepEqual(pager.read(route,1),{arena:null,before:null});
 for(const query of ['arena=','arena=%69ce','arena=lava','arena=ice&arena=night',
  'arena=ice&before=', 'before='+unfiltered.nextCursor+'&arena=ice','arena=ice&','arena=ice\n',''])
  assert.throws(()=>pager.read(route+'?'+query,1),/invalid_history_cursor/);
});

test('SQLite history asks only for the chosen arena before pagination, keeps tie-break order and read-only account scope',async t=>{
 const fixture=createAccounts({dbPath:':memory:',now:()=>1700000000000});
 const server=createServer(async(req,res)=>{if(!await fixture.handle(req,res)){res.writeHead(404);res.end();}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{try{await new Promise((ok,no)=>server.close(e=>e?no(e):ok()));}finally{fixture.close();}});
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,{cookie,data}={})=>{
  const response=await fetch(base+path,{method:data?'POST':'GET',headers:{
   ...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
  return {code:response.status,body:await response.json(),owner:response.headers.get('x-snake-account-id'),
   cache:response.headers.get('cache-control'),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 };
 async function player(username){
  const created=await call('/api/account/register',{data:{username,password:'disposable owned fixture password'}});
  assert.equal(created.code,201);return {id:created.body.id,cookie:created.cookie};
 }
 const a=await player('OwnHistoryArenaA'),b=await player('OwnHistoryArenaB');
 const settle=(matchId,arena,score,id)=>fixture.settleMatch({matchId,arena,cause:'time',ranking:[
  {id:'seat1',nick:'Synthetic',score,rank:1}],awards:[{userId:id,seat:'seat1',coins:10}]});
 for(let i=1;i<=23;i++)settle('aa-ice-'+String(i).padStart(3,'0'),'ice',i,a.id);
 for(let i=1;i<=3;i++)settle('zz-night-'+String(i).padStart(3,'0'),'night',i,a.id);
 settle('bb-other-ice','ice',900,b.id);
 const guest=await call(route+'?arena=ice');
 assert.equal(guest.code,401);assert.equal(guest.owner,null);
 const profileBefore=await call('/api/account/me',a);
 const all=(await call(route,a)).body;
 assert.deepEqual(all.matches.slice(0,3).map(row=>row.arena),['night','night','night']);
 assert.match(all.nextCursor,/^[A-Za-z0-9_-]+$/);
 const first=await call(route+'?arena=ice',a);
 assert.equal(first.code,200);assert.equal(first.owner,String(a.id));assert.match(first.cache,/no-store/);
 assert.deepEqual(first.body.matches.map(row=>[row.arena,row.score]),
  Array.from({length:20},(_,i)=>['ice',23-i]));
 const cursor=first.body.nextCursor;
 assert.match(cursor,/^[A-Za-z0-9_-]+$/);assert.ok(!JSON.stringify(first.body).includes('aa-ice-'));
 const second=await call(route+'?arena=ice&before='+cursor,a);
 assert.deepEqual(second.body.matches.map(row=>row.score),[3,2,1]);assert.equal(second.body.nextCursor,null);
 const night=await call(route+'?arena=night',a);
 assert.deepEqual(night.body.matches.map(row=>[row.arena,row.score]),[['night',3],['night',2],['night',1]]);
 assert.equal(night.body.nextCursor,null);
 assert.deepEqual((await call(route+'?arena=night',b)).body,{matches:[],nextCursor:null});
 for(const [query,user] of [
  ['?before='+cursor,a],['?arena=night&before='+cursor,a],
  ['?arena=ice&before='+cursor,b],['?arena=ice&before='+all.nextCursor,a],
  ['?arena=ice&arena=night',a],['?arena=ice&junk=1',a],['?arena=fire',a],
 ]){
  const denied=await call(route+query,user);
  assert.equal(denied.code,400);assert.equal(denied.owner,null);
  assert.deepEqual(denied.body,{error:'invalid_history_cursor'});
 }
 assert.deepEqual((await call('/api/account/me',a)).body,profileBefore.body);
});
