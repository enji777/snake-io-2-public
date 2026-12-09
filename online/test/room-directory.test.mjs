import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeServer} from '../server.mjs';
import {makeStaging,digest} from '../../staging/render.mjs';

async function boot(t,server){
 const listening=once(server,'listening');server.listen(0,'127.0.0.1');await listening;
 t.after(()=>server.stop());
 return 'http://127.0.0.1:'+server.address().port;
}
const post=(root,path,data,headers)=>fetch(root+path,{method:'POST',
 headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data),signal:AbortSignal.timeout(4000)});
const auth=seat=>({Authorization:'Bearer '+seat.token});
async function enter(root,data){
 const response=await post(root,'/room',data);
 assert.equal(response.status,201);assert.ok(response.headers.has('set-cookie'));
 return response.json();
}
async function error(response,status,name){
 assert.equal(response.status,status);assert.equal(response.headers.get('set-cookie'),null);
 assert.deepEqual(await response.json(),{error:name});
}
async function rows(root,headers){
 const response=await fetch(root+'/rooms',{headers,signal:AbortSignal.timeout(4000)});
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.equal(response.headers.get('set-cookie'),null);
 return (await response.json()).rooms;
}

test('directory only lists opted-in ordinary rooms, fills up and removes empty rooms',async t=>{
 const root=await boot(t,makeServer({maxPlayers:2}));
 const old=await enter(root,{mode:'timed',nick:'CodeOnly'});
 await enter(root,{mode:'training',nick:'TrainingHost'});
 await enter(root,{mode:'quick',nick:'QuickHost'});
 await error(await post(root,'/room',{mode:'training',roomAccess:'open'}),400,'invalid_room_access');
 const host=await enter(root,{mode:'sandbox',arena:'ice',roomAccess:'open',nick:'OpenHost'});
 assert.deepEqual(await rows(root),[{code:host.room,host:'OpenHost',arena:'ice',mode:'sandbox',
  players:1,capacity:2,locked:false,phase:'joinable'}]);
 assert.equal((await enter(root,{code:old.room})).room,old.room);
 const guest=await enter(root,{code:host.room,nick:'Guest'});
 assert.equal(guest.room,host.room);
 assert.equal((await rows(root))[0].phase,'full');
 await error(await post(root,'/room',{code:host.room}),409,'room_full');
 assert.equal((await post(root,'/room/'+host.room+'/leave',{},auth(host))).status,200);
 assert.equal((await rows(root))[0].host,'Guest');
 assert.equal((await post(root,'/room/'+host.room+'/leave',{},auth(guest))).status,200);
 assert.deepEqual(await rows(root),[]);
});

test('listed password room requires its exact password for code or directory entry and never publishes it',async t=>{
 let identities=0;
 const root=await boot(t,makeServer({matchAccounts:{identity(){identities++;}}}));
 const roomPassword=' Иней-雪-778 ';
 await error(await post(root,'/room',{mode:'timed',roomAccess:'password',roomPassword:'short'}),400,'invalid_room_password');
 assert.equal(identities,0);
 const host=await enter(root,{mode:'timed',roomAccess:'password',roomPassword,nick:'LockedHost'});
 assert.equal(identities,1);
 assert.equal(host.guestEntry,true);
 const listed=await rows(root);
 assert.deepEqual(listed,[{code:host.room,host:'LockedHost',arena:'night',mode:'timed',
  roundDurationMs:60_000,players:1,capacity:8,locked:true,phase:'joinable'}]);
 assert.deepEqual(Object.keys(listed[0]).sort(),['arena','capacity','code','host','locked','mode','phase','players','roundDurationMs']);
 assert.equal(JSON.stringify(host).includes(roomPassword),false);
 await error(await post(root,'/room',{code:host.room}),403,'room_password_required');
 await error(await post(root,'/room',{code:host.room,roomPassword:roomPassword.trim()}),403,'room_password_required');
 assert.equal((await rows(root))[0].players,1);
 assert.equal(identities,1);
 const guest=await enter(root,{code:host.room,roomPassword});
 assert.equal(guest.room,host.room);assert.equal(guest.guestEntry,true);
 assert.equal((await rows(root))[0].players,2);
 assert.equal(identities,2);
});

test('closed staging gate protects the entire room directory',async t=>{
 const access='separate-test-gate-code';
 const root=await boot(t,makeStaging({codeHash:digest(access),secure:false}));
 await error(await fetch(root+'/rooms'),401,'staging_access_required');
 const entered=await fetch(root+'/access',{method:'POST',redirect:'manual',body:new URLSearchParams({code:access})});
 assert.equal(entered.status,303);
 const Cookie=entered.headers.get('set-cookie').split(';',1)[0];
 assert.deepEqual(await rows(root,{Cookie}),[]);
});

test('custom names are validated, trimmed, and not advertised for rooms reached only by code',async t=>{
 const root=await boot(t,makeServer());
 for(const roomName of [33,'x'.repeat(33),'😺'.repeat(33),'<b>name</b>','name\u202e','name\nline','\ud801','first\u2029second']){
  await error(await post(root,'/room',{mode:'timed',roomAccess:'open',roomName}),400,'invalid_room_name');
 }
 await error(await post(root,'/room',{mode:'quick',roomName:'No name'}),400,'invalid_room_name');
 await error(await post(root,'/room',{mode:'training',roomName:'No name'}),400,'invalid_room_name');
 const visible=await enter(root,{mode:'timed',roomAccess:'open',roomName:'  Лёд для новичков ❄️  '});
 const hidden=await enter(root,{mode:'timed',roomName:'Только друзья'});
 assert.equal(visible.roomName,'Лёд для новичков ❄️');
 assert.equal(hidden.roomName,'Только друзья');
 const list=await rows(root);
 assert.equal(list.length,1);
 assert.equal(list[0].name,visible.roomName);
 assert.equal(list[0].code,visible.room);
 await error(await post(root,'/room',{code:visible.room,roomName:'Rename attempt'}),400,'invalid_room_name');
 assert.equal((await enter(root,{code:visible.room})).roomName,visible.roomName);
 const unnamed=await enter(root,{mode:'sandbox',roomAccess:'open',roomName:'   '});
 const edge=await enter(root,{mode:'sandbox',roomAccess:'open',roomName:'😺'.repeat(32)});
 assert.equal(edge.roomName,'😺'.repeat(32));
 assert.equal(Object.hasOwn(unnamed,'roomName'),false);
 assert.equal(Object.hasOwn((await rows(root)).find(r=>r.code===unnamed.room),'name'),false);
});

test('only admitted room sees host connection loss; reconnect and natural lease expiry retain start ownership',async t=>{
 const root=await boot(t,makeServer({sessionMs:2100,roundOptions:{seconds:2,countdown:.35}}));
 const host=await enter(root,{mode:'timed',roomAccess:'open',nick:'Host'});
 const visiting=await enter(root,{code:host.room,nick:'Visitor'});
 const watches=[];
 t.after(()=>{for(const w of watches)w.abort();});
 async function watch(seat){
  const controller=new AbortController();watches.push(controller);
  const base=root+'/room/'+seat.room;
  const res=await fetch(base+'/stream',{headers:auth(seat),
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8500)])});
  assert.equal(res.status,200);
  const reader=res.body.getReader(),decoder=new TextDecoder();let buffered='';
  const get=async (event,accept=()=>true)=>{
   for(;;){
    const end=buffered.indexOf('\n\n');
    if(end<0){const {value,done}=await reader.read();assert.equal(done,false);buffered+=decoder.decode(value,{stream:true});continue;}
    const raw=buffered.slice(0,end);buffered=buffered.slice(end+2);
    const prefix='event: '+event+'\ndata: ';
    if(raw.startsWith(prefix)){const data=JSON.parse(raw.slice(prefix.length));if(accept(data))return data;}
   }
  };
  return {get,stop:()=>controller.abort()};
 }
 const guestView=await watch(visiting);
 const pending=await guestView.get('snapshot');
 assert.equal(pending.round.lobby?.hostDisconnected,undefined,'never-connected host did not lose a connection');
 assert.deepEqual(pending.round.lobby?.connecting,[host.id]);
 assert.equal(pending.round.lobby?.disconnected,undefined);
 const first=await watch(host);
 assert.equal((await first.get('welcome')).id,host.id);
 const before=await rows(root);
 first.stop();
 const gap=await guestView.get('snapshot',f=>f.round?.lobby?.hostDisconnected===true);
 assert.equal(gap.round.host,host.id);
 assert.deepEqual(gap.round.lobby?.disconnected,[host.id]);
 assert.equal(gap.round.lobby?.connecting,undefined);
 assert.deepEqual(await rows(root),before,'no public host liveness and no extra capacity');
 await error(await post(root,'/room/'+host.room+'/start-round',{},auth(visiting)),403,'not_host');
 const second=await watch(host);
 assert.equal((await second.get('welcome')).id,host.id);
 const returned=await guestView.get('snapshot',f=>f.round.host===host.id&&!f.round.lobby?.hostDisconnected);
 assert.equal(returned.round.lobby?.disconnected,undefined);
 assert.equal(returned.round.lobby?.connecting,undefined);
 second.stop();
 await guestView.get('snapshot',f=>f.round?.lobby?.hostDisconnected===true);
 const promoted=await guestView.get('snapshot',f=>f.round.host===visiting.id);
 assert.equal(promoted.round.lobby?.hostDisconnected,undefined);
 assert.equal((await post(root,'/room/'+host.room+'/start-round',{},auth(visiting))).status,200);
 guestView.stop();
});

test('directory advertises the room tick budget, not estimated time remaining, and no budget for a sandbox',async t=>{
 const root=await boot(t,makeServer({roundOptions:{seconds:12.25}}));
 const timed=await enter(root,{mode:'timed',roomAccess:'open'});
 const sandbox=await enter(root,{mode:'sandbox',roomAccess:'open'});
 const listed=await rows(root);
 assert.equal(listed.find(row=>row.code===timed.room).roundDurationMs,12240);
 assert.equal(Object.hasOwn(listed.find(row=>row.code===sandbox.room),'roundDurationMs'),false);
});

test('only endless v2 cards advertise the new rules without changing legacy directory entries',async t=>{
 const newer=await boot(t,makeServer({gameplayV2:true}));
 const older=await boot(t,makeServer());
 await enter(newer,{mode:'sandbox',roomAccess:'open',nick:'Endless'});
 await enter(newer,{mode:'timed',roomAccess:'open',nick:'Timed'});
 await enter(older,{mode:'sandbox',roomAccess:'open',nick:'Legacy'});
 const advertised=await rows(newer);
 assert.equal(advertised.find(row=>row.mode==='sandbox').rules,'v2');
 assert.equal(advertised.find(row=>row.mode==='timed').rules,undefined);
 assert.equal((await rows(older))[0].rules,undefined);
});
