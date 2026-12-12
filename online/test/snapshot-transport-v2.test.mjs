import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {makeServer} from '../server.mjs';
import {makeUnifiedServer} from '../../server.mjs';
import {makeGamePage} from '../../unified/page.mjs';
import {renderLobbyHelp} from '../lobby-help.mjs';
import {makeSnapshotLines,privateWireRequest} from '../snapshot-transport-v2.mjs';
import {createSnapshotWireSelection} from '../public/snapshot-wire-client-v2.js';
import {COMPACT_SNAPSHOT_V2,SNAPSHOT_WIRE_HEADER,decodeSnapshot} from '../public/snapshot-wire-v2.js';

const offer={[SNAPSHOT_WIRE_HEADER]:COMPACT_SNAPSHOT_V2};
// The unmodified unified page now describes its existing 15-second Quick fallback.
const unifiedDefaultPage=makeGamePage({quickBotFillMs:15000});
const query='?wire='+COMPACT_SNAPSHOT_V2;
const oldClient=await readFile(new URL('../public/client.js',import.meta.url));
const oldPage=Buffer.from(renderLobbyHelp(await readFile(new URL('../public/index.html',import.meta.url),'utf8')));
async function serve(t,options,factory=makeServer){
 const server=factory({roundOptions:{seconds:.65,countdown:.15},...options});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.stop());
 const root='http://127.0.0.1:'+server.address().port;
 const call=(path,options={})=>fetch(root+path,{signal:AbortSignal.timeout(6000),...options});
 async function enter(data){
  const res=await call('/room',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal(res.status,201);return res.json();
 }
 const op=(p,name,{method='POST',data,headers={},signal}={})=>call('/room/'+p.room+'/'+name,{method,
  headers:{authorization:'Bearer '+p.token,...(data?{'content-type':'application/json'}:{}),...headers},
  ...(signal?{signal}:{}),body:data?JSON.stringify(data):undefined});
 async function watch(p,headers={}){
  const abort=new AbortController();
  const response=await op(p,'stream',{method:'GET',headers,signal:AbortSignal.any([abort.signal,AbortSignal.timeout(5500)])});
  if(response.status!==200){abort.abort();return {status:response.status};}
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let q='';
  return {status:200,close:()=>abort.abort(),async next(event,predicate=()=>true){
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.read();assert.equal(done,false);q+=decoder.decode(value,{stream:true});continue;}
    const raw=q.slice(0,i);q=q.slice(i+2);
    const match=/^event: ([a-z]+)\ndata: (.+)$/s.exec(raw);
    assert.ok(match);
    const obj=JSON.parse(match[2]);
    if(match[1]==='heartbeat'){
     const beat=await op(p,'heartbeat',{data:obj});assert.equal(beat.status,200);await beat.arrayBuffer();
    }
    if(match[1]===event&&predicate(obj))return obj;
   }
  }};
 }
 return {call,enter,op,watch};
}

test('private request guard denies nonlocal endpoints, forwarded hosts and wrong listening port',()=>{
 const direct={socket:{localAddress:'127.0.0.1',remoteAddress:'127.0.0.1',localPort:41331},
  headers:{host:'127.0.0.1:41331'}};
 assert.equal(privateWireRequest(direct,true),true);
 assert.equal(privateWireRequest(direct,'true'),false);
 for(const socket of [
  {...direct.socket,remoteAddress:'192.0.2.5'},
  {...direct.socket,localAddress:'192.0.2.5'},
  {...direct.socket,localPort:41332},
  {...direct.socket,encrypted:true}
 ])assert.equal(privateWireRequest({...direct,socket},true),false);
 assert.equal(privateWireRequest({...direct,headers:{host:'outside.test:41331'}},true),false);
});

test('line factory reuses each requested format once, reuses fallback bytes, and never encodes for legacy only',()=>{
 const frame={players:[],food:[],tick:17};
 let encoded=0,serial=0;
 const line=makeSnapshotLines(frame,{encode(_frame){encoded++;return {...frame,wire:COMPACT_SNAPSHOT_V2};},
  serialize(value){serial++;return JSON.stringify(value);}});
 assert.equal(line(false),'event: snapshot\ndata: '+JSON.stringify(frame)+'\n\n');
 assert.equal(line(false),line(false));
 assert.equal(encoded,0);assert.equal(serial,1);
 assert.equal(line(true),line(true));assert.equal(encoded,1);assert.equal(serial,2);
 const fallback=makeSnapshotLines(frame,{encode(x){encoded++;return x;},serialize(x){serial++;return JSON.stringify(x);}});
 assert.equal(fallback(true),fallback(false));assert.equal(encoded,2);assert.equal(serial,3);
});

test('disabled default preserves legacy assets byte-for-byte even when queried and never emits a v2 packet',async t=>{
 const app=await serve(t);
 for(const url of ['/', '/'+query, '/online'+query]){
  const page=await app.call(url);
  assert.deepEqual(Buffer.from(await page.arrayBuffer()),oldPage);
 }
 assert.deepEqual(Buffer.from(await (await app.call('/client.js')).arrayBuffer()),oldClient);
 for(const path of ['/client-compact-v2.js','/snapshot-wire-client-v2.js','/snapshot-wire-v2.js']){
  const missing=await app.call(path);assert.equal(missing.status,404);
 }
 const p=await app.enter({mode:'timed'}),s=await app.watch(p,offer);t.after(s.close);
 assert.deepEqual(await s.next('welcome'),{id:p.id,seq:0});
 assert.equal(Object.hasOwn(await s.next('snapshot'),'wire'),false);
});

test('enabled HTML is separately derived only on unforwarded private loopback and keeps the original module/CSP',async t=>{
 const app=await serve(t,{privateSnapshotWireV2:true},makeUnifiedServer);
 const normal=await app.call('/online');
 const csp=normal.headers.get('content-security-policy');
 assert.deepEqual(Buffer.from(await normal.arrayBuffer()),unifiedDefaultPage);
 const expected=unifiedDefaultPage.toString().replace('src="/client.js"','src="/client-compact-v2.js"');
 const lab=await app.call('/online'+query);
 assert.equal(await lab.text(),expected);
 assert.equal(lab.headers.get('content-security-policy'),csp);
 const branch=await app.call('/client-compact-v2.js');
 assert.equal(branch.status,200);
 const browser=await branch.text();
 assert.match(browser,/snapshotWire\.streamHeaders\(auth\(s\)\)/);
 assert.match(browser,/event==='snapshot'\?snapshotWire\.decodeData\(data,s\.mode\):JSON\.parse\(data\)/);
 const decoded=browser.indexOf('snapshotWire.decodeData(data,s.mode)');
 const delivered=browser.indexOf('const sample=setFrame(obj,restored,markAccepted);');
 assert.ok(decoded>=0&&delivered>decoded);
 assert.match(browser,/function setFrame\(obj,restored=false,onAccepted\)\{[\s\S]*?if\(!acceptPortalFrame\(obj,player,restored,now\)\)return false;\s*onAccepted\?\.\(restored,obj\);/);
 assert.match(browser,/const markAccepted=\(restored,frame\)=>\{[\s\S]*?watch\.seen\(\);/);
 assert.match(browser,/if\(sample===false\)continue;\s*recordTrainingWire\(obj,s,snapshotWire\.receivedKind\?\.\(obj\)\?\?'unknown'\);/);
 assert.deepEqual(Buffer.from(await (await app.call('/client.js')).arrayBuffer()),oldClient);
 for(const headers of [
  {'x-forwarded-for':'192.0.2.7'},{Forwarded:'for=192.0.2.7'},{Via:'1.1 fixture'},
  {'x-real-ip':'192.0.2.7'},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},
  {Origin:'http://outside.invalid'}
 ]){
  assert.deepEqual(Buffer.from(await (await app.call('/online'+query,{headers})).arrayBuffer()),unifiedDefaultPage);
  assert.equal((await app.call('/client-compact-v2.js',{headers})).status,404);
 }
 assert.equal((await app.call('/snapshot-wire-v2.js')).status,200);
 assert.equal((await app.call('/snapshot-wire-client-v2.js')).status,200);
 assert.deepEqual(Buffer.from(await (await app.call('/online'+query+'&wire='+COMPACT_SNAPSHOT_V2)).arrayBuffer()),unifiedDefaultPage);
});

test('private compact and legacy clients see equal same-tick active ACK and final, fallback on same seat is full',async t=>{
 const app=await serve(t,{privateSnapshotWireV2:true});
 const legacy=await app.enter({mode:'timed',arena:'ice',nick:'Обычный'});
 assert.equal((await app.call('/room/'+legacy.room+'/stream',{headers:offer})).status,401);
 const compact=await app.enter({code:legacy.room,nick:'Компактный'});
 const selection=createSnapshotWireSelection();
 const x=await app.watch(legacy),y=await app.watch(compact,selection.streamHeaders({}));
 t.after(x.close);t.after(y.close);
 assert.deepEqual(await y.next('welcome'),{id:compact.id,seq:0});
 assert.equal((await y.next('snapshot')).wire,COMPACT_SNAPSHOT_V2);
 assert.equal(Object.hasOwn(await x.next('snapshot'),'wire'),false);
 assert.equal((await app.op(legacy,'start-round')).status,200);
 const yActive=await y.next('snapshot',frame=>frame.round?.phase==='active');
 assert.deepEqual(await x.next('snapshot',frame=>frame.tick===yActive.tick),decodeSnapshot(yActive));
 assert.deepEqual(await (await app.op(compact,'input',{data:{seq:1,angle:0,boost:false}})).json(),{ok:true,seq:1});
 const ack=await y.next('snapshot',frame=>frame.players.some(p=>p.id===compact.id&&p.ack===1));
 assert.equal(ack.wire,COMPACT_SNAPSHOT_V2);
 assert.deepEqual(await x.next('snapshot',frame=>frame.tick===ack.tick),decodeSnapshot(ack));
 const [left,right]=await Promise.all([x.next('snapshot',p=>p.round?.phase==='finished'),y.next('snapshot',p=>p.round?.phase==='finished')]);
 assert.deepEqual(left.round,decodeSnapshot(right).round);
 assert.deepEqual(left.players,decodeSnapshot(right).players);
 assert.deepEqual(selection.decodeData(JSON.stringify(right),'timed'),left);
 const missingRanking={...right,round:{...right.round}};
 delete missingRanking.round.ranking;
 assert.throws(()=>selection.decodeData(JSON.stringify(missingRanking),'timed'),/invalid_snapshot_frame/);
 assert.deepEqual(selection.streamHeaders({}),{});
 y.close();
 // Existing client recovery uses the same bearer and bounded retry, not a join.
 let replacement;
 for(let i=0;i<8;i++){
  replacement=await app.watch(compact,selection.streamHeaders({}));
  if(replacement.status===200)break;
  assert.equal(replacement.status,409);
  await delay(25);
 }
 assert.equal(replacement.status,200);t.after(replacement.close);
 assert.deepEqual(await replacement.next('welcome'),{id:compact.id,seq:1});
 const full=await replacement.next('snapshot');
 assert.equal(Object.hasOwn(full,'wire'),false);
 assert.deepEqual(full.round,left.round);
 assert.deepEqual(full.players,left.players);
 const ordinaryDecoded=selection.decodeData(JSON.stringify(full),'timed');
 assert.deepEqual(ordinaryDecoded,full);
 assert.equal(selection.receivedKind(ordinaryDecoded),'ordinary');
});

test('browser variant drops malformed tagged/JSON data and next request retains auth while rolling back format',()=>{
 const legacy={tick:42,arena:'night',training:false,world:{width:1024,height:704},food:[],players:[]};
 const packed={...legacy,wire:COMPACT_SNAPSHOT_V2,food:''};
 const auth={Authorization:'Bearer synthetic'};
 for(const malformed of [JSON.stringify({...packed,food:'AAA!'}),JSON.stringify({...packed,wire:'future'}),'{','{}']){
  const wire=createSnapshotWireSelection();
  assert.deepEqual(wire.streamHeaders(auth),{...auth,...offer});
  assert.deepEqual(wire.decodeData(JSON.stringify(legacy)),legacy);
  assert.deepEqual(wire.decodeData(JSON.stringify(packed)),legacy);
  assert.throws(()=>wire.decodeData(malformed));
  assert.equal(wire.streamHeaders(auth),auth);
  assert.deepEqual(wire.decodeData(JSON.stringify(legacy)),legacy);
  assert.throws(()=>wire.decodeData(JSON.stringify(packed)),/unexpected_snapshot_wire/);
  assert.equal(wire.streamHeaders(auth),auth);
 }
});

test('tagged frames require actual timed renderer/player fields before state can be accepted',()=>{
 const player={id:'fixture-player',nick:'Пилот',color:'#abcdef',alive:true,shield:false,boost:false,score:4,
  ack:100,bodySerial:90,x:120.1,y:250.5,heading:912.123456789,turn:-1.2,spin:.4,body:''};
 const round={number:1,phase:'finished',training:false,host:player.id,leftMs:0,cause:'time',
  ranking:[{id:player.id,nick:player.nick,rank:1,score:4}]};
 const valid={wire:COMPACT_SNAPSHOT_V2,tick:42,arena:'ice',training:false,world:{width:1024,height:704},
  food:'',players:[player],round};
 const decode=(frame,mode='timed')=>createSnapshotWireSelection().decodeData(JSON.stringify(frame),mode);
 assert.equal(decode(valid).players[0].heading,912.123456789,'accumulated angle remains exact');
 for(const phase of ['waiting','countdown','active','settling']){
  const frame={...valid,round:{...round,phase,leftMs:phase==='active'||phase==='countdown'?40:0,cause:null,ranking:[]}};
  assert.equal(decode(frame).round.phase,phase);
 }
 const noRound={...valid};delete noRound.round;
 assert.equal(Object.hasOwn(decode(noRound,'sandbox'),'round'),false);
 assert.throws(()=>decode(noRound),/invalid_snapshot_frame/);
 assert.throws(()=>decode(valid,'sandbox'),/invalid_snapshot_frame/);
 for(const frame of [
  {...valid,world:null},{...valid,arena:'other'},
  {...valid,round:{...round,phase:'surprise'}},{...valid,round:{...round,ranking:undefined}},
  {...valid,round:{...round,ranking:[{}]}},{...valid,round:{...round,ranking:[{...round.ranking[0],rank:2}]}},
  {...valid,round:{...round,host:undefined}},{...valid,round:{...round,cause:null}},
  {...valid,round:{...round,leftMs:-1}},{...valid,round:{...round,training:true}},
  {...valid,players:[{...player,x:1e12}]},{...valid,players:[{...player,y:20.001}]},
  {...valid,players:[{...player,heading:null}]},{...valid,players:[{...player,spin:undefined}]},
  {...valid,players:[{...player,ack:1.5}]},{...valid,players:[{...player,bodySerial:-1}]},
  {...valid,players:[{...player,nick:{}}]},{...valid,players:[{...player,alive:'yes'}]},
  {...valid,players:[player,{...player}]}
 ])assert.throws(()=>decode(frame),/invalid_snapshot_frame/);
 const legacyMinimal={tick:42,food:[],players:[]};
 assert.deepEqual(decode(legacyMinimal),legacyMinimal,'an untagged fallback stays on its legacy contract');
});

test('private V3 is explicitly gated and preserves V2, legacy frames and authoritative results',async t=>{
 const v3=await import('../public/snapshot-wire-v3.js');
 const format=v3.COMPACT_SNAPSHOT_V3, queryV3='?wire='+format;
 const h={[SNAPSHOT_WIRE_HEADER]:format};
 const normal=await serve(t,{},makeUnifiedServer);
 assert.deepEqual(Buffer.from(await (await normal.call('/online'+queryV3)).arrayBuffer()),unifiedDefaultPage);
 assert.equal((await normal.call('/client-compact-v3.js')).status,404);
 assert.equal((await normal.call('/snapshot-wire-v3.js')).status,404);
 const app=await serve(t,{privateSnapshotWireV2:true,privateSnapshotWireV3:true});
 assert.match(await (await app.call('/'+queryV3)).text(),/src="\/client-compact-v3\.js"/);
 assert.match(await (await app.call('/'+query)).text(),/src="\/client-compact-v2\.js"/);
 assert.equal((await app.call('/client-compact-v3.js',{headers:{Via:'1.1 fixture'}})).status,404);
 assert.deepEqual(Buffer.from(await (await app.call('/'+queryV3,{headers:{'Sec-Fetch-Site':'cross-site'}})).arrayBuffer()),oldPage);
 const p=await app.enter({mode:'timed',arena:'ice',nick:'Host'});
 const q=await app.enter({code:p.room,nick:'V2'});
 const r=await app.enter({code:p.room,nick:'V3'});
 const w=await app.enter({code:p.room,nick:'Forwarded'});
 const a=await app.watch(p), b=await app.watch(q,offer), c=await app.watch(r,h),
  d=await app.watch(w,{...h,Via:'1.1 fixture'});
 for(const s of [a,b,c,d])t.after(s.close);
 assert.equal((await c.next('snapshot')).wire,format);
 assert.equal((await b.next('snapshot')).wire,COMPACT_SNAPSHOT_V2);
 assert.equal((await d.next('snapshot')).wire,undefined);
 assert.equal((await app.op(p,'start-round')).status,200);
 const zActive=await c.next('snapshot',f=>f.round?.phase==='active');
 const [xActive,yActive]=await Promise.all([a.next('snapshot',f=>f.tick===zActive.tick),b.next('snapshot',f=>f.tick===zActive.tick)]);
 assert.deepEqual(v3.decodeSnapshot(zActive),xActive);
 assert.deepEqual(decodeSnapshot(yActive),xActive);
 const [xFinal,yFinal,zFinal]=await Promise.all([a,b,c].map(s=>s.next('snapshot',f=>f.round?.phase==='finished')));
 assert.deepEqual(v3.decodeSnapshot(zFinal),xFinal);
 assert.deepEqual(decodeSnapshot(yFinal),xFinal);
 const select=createSnapshotWireSelection(format);
 assert.deepEqual(select.streamHeaders({}),h);
 const wireDecoded=select.decodeData(JSON.stringify(zFinal),'timed');
 assert.deepEqual(wireDecoded,xFinal);
 assert.equal(select.receivedKind(wireDecoded),format);
 assert.equal(select.receivedKind(xFinal),'ordinary');
 const malformed={...zFinal,round:{...zFinal.round}};
 delete malformed.round.ranking;
 assert.throws(()=>select.decodeData(JSON.stringify(malformed),'timed'),/invalid_snapshot_frame/);
 assert.deepEqual(select.streamHeaders({}),{});
});

test('each opt-in compact page serves its complete module graph; the other wrapper stays off',async t=>{
 for(const version of [2,3]){
  const app=await serve(t,{['privateSnapshotWireV'+version]:true},makeUnifiedServer);
  const own='/client-compact-v'+version+'.js';
  const other='/client-compact-v'+(version===2?3:2)+'.js';
  const client=await app.call(own);
  assert.equal(client.status,200);
  const body=await client.text();
  assert.match(body,version===3?/createSnapshotWireSelection\('deltas8-v3'\)/:/createSnapshotWireSelection\(\)/);
  assert.equal((await app.call(other)).status,404);
  const queue=new Set([...body.matchAll(/from ['"]\.\/([^'"]+)['"]/g)].map(m=>m[1]));
  for(const name of queue){
   const dep=await app.call('/'+name);
   assert.equal(dep.status,200,name);
   assert.match(dep.headers.get('content-type'),/javascript/);
   for(const hit of (await dep.text()).matchAll(/from ['"]\.\/([^'"]+)['"]/g))queue.add(hit[1]);
  }
  assert.ok(queue.has('snapshot-wire-v3.js')&&queue.has('snapshot-wire-v2.js'));
 }
});
