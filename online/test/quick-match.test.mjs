import {test} from 'node:test';
import assert from 'node:assert/strict';
import {on,once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {makeServer} from '../server.mjs';

async function boot(t,configuration={}){
 const service=makeServer({roundOptions:{seconds:.65,countdown:.15},...configuration});
 service.listen(0,'127.0.0.1');await once(service,'listening');t.after(()=>service.stop());
 const base='http://127.0.0.1:'+service.address().port;
 const call=(route,options={})=>fetch(base+route,{signal:AbortSignal.timeout(6000),...options});
 const joinRaw=data=>call('/room',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
 const join=async data=>{const r=await joinRaw(data);assert.equal(r.status,201);return r.json();};
 const op=(p,name,options={})=>call('/room/'+p.room+'/'+name,{method:'POST',...options,headers:{
  authorization:'Bearer '+p.token,...options.headers
 }});
 async function watch(p){
  const abort=new AbortController();
  const response=await op(p,'stream',{method:'GET',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(6000)])});
  assert.equal(response.status,200);
  const reader=response.body.getReader(),decoder=new TextDecoder();let q='';
  async function nextSnapshot(){
   for(;;){
    const end=q.indexOf('\n\n');
    if(end<0){
     const {value,done}=await reader.read();assert.ok(!done);q+=decoder.decode(value,{stream:true});continue;
    }
    const e=q.slice(0,end);q=q.slice(end+2);
    if(!e.startsWith('event: snapshot\ndata: '))continue;
    return JSON.parse(e.slice(e.indexOf('\ndata: ')+7));
   }
  }
  return {close:()=>abort.abort(),nextSnapshot,phase:async name=>{
   for(;;){
    const frame=await nextSnapshot();
    if(frame.round?.phase===name)return frame;
   }
  }};
 }
 async function waitForStreamClose(p){
  // Observe the real local ServerResponse close, not a sleep or a synthetic
  // HTTP failure. No extra application route or state mutation.
  const signal=AbortSignal.timeout(5000);
  for await(const [req,res] of on(service,'request',{signal})){
   if(req.method==='GET'&&req.url==='/room/'+p.room+'/stream'){
    await once(res,'close',{signal});return;
   }
  }
 }
 async function resume(p,cookie){
  const r=await call('/room/'+p.room+'/resume',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},
   body:JSON.stringify({id:p.id})});
  assert.equal(r.status,200);return r.json();
 }
 async function captureStream(p){
  const signal=AbortSignal.timeout(5000);
  for await(const [req,res] of on(service,'request',{signal})){
   if(req.method==='GET'&&req.url==='/room/'+p.room+'/stream'&&
    req.headers.authorization==='Bearer '+p.token)return res;
  }
 }
 return {joinRaw,join,op,watch,waitForStreamClose,resume,captureStream};
}
const quick=(nick,arena='night')=>({nick,arena,mode:'quick'});

test('quick match pairs two ready clients on one arena, starts once, preserves result across disconnect',async t=>{
 const a=await boot(t),p=await a.join(quick('Один','ice')),first=await a.watch(p);
 try{
  assert.equal(p.quick,true);
  assert.equal((await first.phase('waiting')).players.length,1);
  assert.equal((await a.op(p,'start-round')).status,409);
  assert.equal((await a.joinRaw({code:p.room,nick:'Не из очереди'})).status,404);
  assert.equal((await a.joinRaw({...quick('С кодом'),code:p.room})).status,400);
  const [second,extra]=await Promise.all([a.join(quick('Одна заявка','ice')),a.join(quick('Другая заявка','ice'))]);
  const peer=second.room===p.room?second:extra,future=second.room===p.room?extra:second;
  assert.equal(peer.room,p.room);assert.notEqual(future.room,p.room);
  const waiting=await first.phase('waiting');
  assert.equal(waiting.round.number,0);
  const watched=await a.watch(peer);
  try{
   const [live1,live2]=await Promise.all([first.phase('active'),watched.phase('active')]);
   assert.equal(live1.round.number,1);assert.equal(live2.round.number,1);
   assert.equal(live1.players.length,2);
   assert.ok(live1.players.every(x=>!x.bot));
   watched.close();
   const finish=await first.phase('finished');
   const returned=await a.watch(peer);
   try{
    const confirmed=await returned.phase('finished');
    assert.deepEqual(confirmed.round,finish.round);
    assert.deepEqual(finish.round.ranking.map(r=>r.id).sort(),[p.id,peer.id].sort());
   }finally{returned.close();}
   assert.equal((await a.op(future,'leave')).status,200);
   assert.equal((await a.op(p,'start-round')).status,409);
   assert.notEqual((await a.join(quick('Новый','ice'))).room,p.room);
  }finally{watched.close();}
 }finally{first.close();}
});

test('quick matching is partitioned by arena and separate from private and training rooms',async t=>{
 const api=await boot(t);
 const ordinary=await api.join({mode:'timed',nick:'Хозяин',arena:'night'});
 const training=await api.join({mode:'training',nick:'Тренировка',arena:'night'});
 const night=await api.join(quick('Тёмный')),ice=await api.join(quick('Ледяной','ice'));
 assert.equal(new Set([ordinary.room,training.room,night.room,ice.room]).size,4);
 assert.equal(ordinary.quick,undefined);
 assert.equal(training.training,true);
 assert.equal((await api.join(quick('Соперник тёмный'))).room,night.room);
 assert.equal((await api.join(quick('Соперник ледяной','ice'))).room,ice.room);
 assert.equal((await api.join({code:ordinary.room,nick:'Гость по коду'})).room,ordinary.room);
 const quickOnly=await api.op(ordinary,'leave-waiting');
 assert.equal(quickOnly.status,409);
 assert.deepEqual(await quickOnly.json(),{error:'wrong_mode'});
 assert.equal((await api.op(ordinary,'leave')).status,200);
 assert.equal((await api.op(ordinary,'stream',{method:'GET'})).status,401);
});

test('cancel and stale pre-game lease release slots without evicting the remaining player',async t=>{
 const api=await boot(t,{quickLeaseMs:160});
 const first=await api.join(quick('Первый'));
 const keep=await api.watch(first);
 try{
  const second=await api.join(quick('Второй'));
  assert.equal(second.room,first.room);
  assert.equal((await api.op(second,'leave')).status,200);
  assert.equal((await api.op(second,'stream',{method:'GET'})).status,401);
  const neverConnected=await api.join(quick('Не подключился'));
  assert.equal(neverConnected.room,first.room);
  // Timer cleanup, not writer scheduling, determines release.
  await delay(260);
  const substitute=await api.join(quick('Новый'));
  assert.equal(substitute.room,first.room);
  assert.equal((await api.op(neverConnected,'stream',{method:'GET'})).status,401);
  const other=await api.watch(substitute);
  try{
   const frame=await keep.phase('active');
   assert.deepEqual(frame.players.map(x=>x.id).sort(),[first.id,substitute.id].sort());
  }finally{other.close();}
 }finally{keep.close();}
});

test('a previously streamed waiting seat stays resumable without taking a new challenger offline',async t=>{
 const api=await boot(t);
 const joined=await api.joinRaw(quick('Первая заявка'));
 assert.equal(joined.status,201);
 const cookie=joined.headers.get('set-cookie').split(';',1)[0],first=await joined.json();
 const closeObserved=api.waitForStreamClose(first);
 // Keep a rejection handled during earlier unrelated HTTP assertions.
 void closeObserved.catch(()=>{});
 const original=await api.watch(first);
 t.after(original.close);
 assert.deepEqual((await original.phase('waiting')).players.map(p=>p.id),[first.id]);
 // The user's cancel POST never arrives. Only the actual socket goes away.
 original.close();await closeObserved;

 // Ice is already live and must not be considered by either Night request.
 const ice=await api.join(quick('Другая арена','ice')),iceStream=await api.watch(ice);
 t.after(iceStream.close);
 assert.deepEqual((await iceStream.phase('waiting')).players.map(p=>p.id),[ice.id]);
 // These genuinely fresh seats can pair provisionally before either SSE
 // opens; they needn't wait for the first player's still-valid resume lease.
 const [b,c]=await Promise.all([api.join(quick('Новая заявка Б')),api.join(quick('Новая заявка В'))]);
 assert.notEqual(b.room,first.room);assert.notEqual(b.room,ice.room);assert.equal(c.room,b.room);
 assert.equal(b.arena,'night');assert.equal(c.arena,'night');
 const [sb,sc]=await Promise.all([api.watch(b),api.watch(c)]);
 t.after(sb.close);t.after(sc.close);
 for(const frame of await Promise.all([sb.phase('active'),sc.phase('active')])){
  assert.equal(frame.round.number,1);
  assert.deepEqual(frame.players.map(p=>p.id).sort(),[b.id,c.id].sort());
 }

 // Cookie recovery returns the exact original seat. Once its new SSE really
 // opens, it becomes a valid waiting incumbent, without disturbing B/C.
 const returned=await api.resume(first,cookie);
 assert.equal(returned.id,first.id);assert.equal(returned.room,first.room);
 assert.notEqual(returned.token,first.token);
 const resumed=await api.watch(returned);
 t.after(resumed.close);
 const stillWaiting=await resumed.phase('waiting');
 assert.equal(stillWaiting.round.number,0);
 assert.deepEqual(stillWaiting.players.map(p=>p.id),[first.id]);
 const d=await api.join(quick('Соперник вернувшегося'));
 assert.equal(d.room,first.room);
 const sd=await api.watch(d);t.after(sd.close);
 const [restoredLive,bFinal,cFinal]=await Promise.all([
  resumed.phase('active'),sb.phase('finished'),sc.phase('finished')]);
 assert.deepEqual(restoredLive.players.map(p=>p.id).sort(),[first.id,d.id].sort());
 assert.deepEqual(bFinal.round,cFinal.round);
 assert.deepEqual(bFinal.round.ranking.map(p=>p.id).sort(),[b.id,c.id].sort());
});

test('Quick waits when a real paired SSE ends before its close callback clears the seat',async t=>{
 // Capture only this test server's 40 ms callback. Step it manually after
 // destroying a real connected response, in the same JS turn before close.
 // Restore the global immediately, before any network I/O is awaited.
 const interval=globalThis.setInterval;
 let tick;
 const timer=t.mock.method(globalThis,'setInterval',(callback,ms)=>{
  assert.equal(ms,40);assert.equal(tick,undefined);
  tick=callback;
  return interval(()=>{},60000);
 });
 let started;
 try{started=boot(t);}finally{timer.mock.restore();}
 const api=await started;
 const joined=await api.joinRaw(quick('Ожидающий'));
 assert.equal(joined.status,201);
 const cookie=joined.headers.get('set-cookie').split(';',1)[0],a=await joined.json();
 const b=await api.join(quick('Соперник'));
 assert.equal(a.room,b.room);
 const captured=api.captureStream(a);
 void captured.catch(()=>{});
 const [sa,sb]=await Promise.all([api.watch(a),api.watch(b)]);
 t.after(sa.close);t.after(sb.close);
 for(const frame of await Promise.all([sa.nextSnapshot(),sb.nextSnapshot()])){
  assert.equal(frame.round.phase,'waiting');assert.equal(frame.round.number,0);
  assert.deepEqual(frame.players.map(p=>p.id).sort(),[a.id,b.id].sort());
 }
 const response=await captured;
 const actualClose=once(response,'close',{signal:AbortSignal.timeout(5000)});
 void actualClose.catch(()=>{});
 let closeSeen=false;
 response.once('close',()=>{closeSeen=true;});
 response.destroy();
 assert.equal(response.destroyed,true);
 assert.equal(closeSeen,false,'pre-countdown tick takes place before socket-close callbacks');
 tick();
 const waiting=await sb.nextSnapshot();
 assert.equal(waiting.round.phase,'waiting');assert.equal(waiting.round.number,0);
 await actualClose;
 const recovered=await api.resume(a,cookie);
 assert.equal(recovered.id,a.id);assert.equal(recovered.room,a.room);
 assert.notEqual(recovered.token,a.token);
 const back=await api.watch(recovered);t.after(back.close);
 assert.equal((await back.nextSnapshot()).round.number,0);
 tick();
 for(const frame of await Promise.all([back.nextSnapshot(),sb.nextSnapshot()])){
  assert.equal(frame.round.phase,'countdown');assert.equal(frame.round.number,1);
  assert.deepEqual(frame.players.map(p=>p.id).sort(),[a.id,b.id].sort());
 }
});

test('leaving an active quick match does not erase the player or their result',async t=>{
 const api=await boot(t,{roundOptions:{seconds:.8,countdown:.15}});
 const first=await api.join(quick('Первый')), second=await api.join(quick('Второй'));
 const a=await api.watch(first), b=await api.watch(second);
 t.after(()=>{a.close();b.close()});
 await Promise.all([a.phase('active'),b.phase('active')]);
 assert.equal((await api.op(second,'leave')).status,200);
 const final=await a.phase('finished');
 assert.ok(final.players.some(p=>p.id===second.id));
 assert.ok(final.round.ranking.some(p=>p.id===second.id));
});

test('training switch acknowledges atomic removal of one connected owned waiting seat only',async t=>{
 const api=await boot(t);
 const seat=await api.join(quick('Один'));
 const beforeActiveStream=await api.op(seat,'leave-waiting');
 assert.equal(beforeActiveStream.status,409);
 assert.deepEqual(await beforeActiveStream.json(),{error:'stream_required'});
 const waiting=await api.watch(seat);
 try{
  assert.equal((await waiting.phase('waiting')).players.length,1);
  const removed=await api.op(seat,'leave-waiting');
  assert.equal(removed.status,200);
  assert.deepEqual(await removed.json(),{ok:true,trainingReady:true});
  assert.equal((await api.op(seat,'leave-waiting')).status,404);
  assert.equal((await api.op(seat,'stream',{method:'GET'})).status,404);
 }finally{waiting.close();}
 const training=await api.join({mode:'training',nick:'Тот же игрок',arena:'night'});
 assert.equal(training.training,true);
 assert.notEqual(training.room,seat.room);
 const later=await api.watch(training);
 try{
  const wrong=await api.op(training,'leave-waiting');
  assert.equal(wrong.status,409);
  assert.deepEqual(await wrong.json(),{error:'wrong_mode'});
  await later.phase('waiting');
 }finally{later.close();}
});

test('second seat wins the training switch race without mutating Quick seats or result',async t=>{
 const api=await boot(t,{roundOptions:{seconds:1,countdown:.22}});
 const one=await api.join(quick('Один')), first=await api.watch(one);
 try{
  const wait=await first.phase('waiting');
  assert.equal(wait.players.length,1);
  const two=await api.join(quick('Второй')); // by design not yet streaming
  assert.equal(two.room,one.room);
  // The original click could still be based on the one-player frame above.
  const tooLate=await api.op(one,'leave-waiting');
  assert.equal(tooLate.status,409);
  assert.deepEqual(await tooLate.json(),{error:'quick_already_matched'});
  const second=await api.watch(two);
  try{
   await Promise.all([first.phase('countdown'),second.phase('countdown')]);
   const countdown=await api.op(one,'leave-waiting');
   assert.equal(countdown.status,409);
   await Promise.all([first.phase('active'),second.phase('active')]);
   const active=await api.op(one,'leave-waiting');
   assert.equal(active.status,409);
   const [a,b]=await Promise.all([first.phase('finished'),second.phase('finished')]);
   assert.equal(a.players.length,2);
   assert.ok(a.players.every(p=>!p.bot));
   assert.deepEqual(a.round,b.round);
  }finally{second.close();}
 }finally{first.close();}
});

test('solo Quick waits for a new continuous stream after disconnect, then plays a guest bot match',async t=>{
 let starts=0,records=0;
 const api=await boot(t,{quickBotFillMs:420,matchAccounts:{
  identity:()=>({rewardSeat:()=>42}),
  start:()=>{starts++;throw Error('Quick must not allocate a match id')},
  record:()=>{records++;throw Error('Quick must not save a result')}
 }});
 const p=await api.join(quick('Соло')),first=await api.watch(p);
 try{
  assert.equal((await first.phase('waiting')).players.length,1);
  first.close();
  await delay(500);
  const resumed=await api.watch(p);
  try{
   assert.equal((await resumed.phase('waiting')).round.number,0);
   const live=await resumed.phase('active');
   assert.equal(live.players.filter(x=>x.bot===true).length,1);
   const final=await resumed.phase('finished');
   assert.equal(final.round.ranking.length,2);
   assert.equal(final.round.ranking.filter(x=>x.bot===true).length,1);
   assert.equal(starts,0);assert.equal(records,0);
  }finally{resumed.close();}
 }finally{first.close();}
});

test('a human connection takes priority over bot fill while a Quick room has two seats',async t=>{
 const api=await boot(t,{quickBotFillMs:550}),p=await api.join(quick('Первый'));
 const first=await api.watch(p);
 try{
  await first.phase('waiting');
  const q=await api.join(quick('Второй'));
  assert.equal(q.room,p.room);
  await delay(650);
  const second=await api.watch(q);
  try{
   const [a,b]=await Promise.all([first.phase('active'),second.phase('active')]);
   for(const frame of [a,b]){
    assert.equal(frame.players.length,2);assert.ok(frame.players.every(x=>!x.bot));
   }
  }finally{second.close();}
 }finally{first.close();}
});
