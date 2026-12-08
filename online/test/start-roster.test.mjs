import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {makeServer} from '../server.mjs';

const header='X-Snake-Start-Roster';
const roster=/^[0-9a-f]{24}$/;
const pathFor=(seat,action)=>'/room/'+seat.room+'/'+action;

async function boot(t){
 const calls={eligibility:0,preparations:[]};
 const app=makeServer({roundOptions:{seconds:.4,countdown:.15},matchAccounts:{
  identity:req=>({rewardSeat:()=>{calls.eligibility++;return Number(req.headers['x-test-account'])||null;}}),
  start:payload=>{calls.preparations.push(payload);},
  abortStart:()=>true,
  record:()=>true
 }});
 const listening=once(app,'listening');
 app.listen(0,'127.0.0.1');
 await listening;
 const root='http://127.0.0.1:'+app.address().port;
 const controller=new AbortController();
 t.after(async()=>{controller.abort();await app.stop();});

 // Raw pairs keep actual duplicate fields intact (Fetch would join them).
 const post=(path,data,raw=[],seat)=>new Promise((resolve,reject)=>{
  const body=JSON.stringify(data);
  const headers=['Host',new URL(root).host,'Content-Type','application/json','Content-Length',String(Buffer.byteLength(body)),...raw];
  if(seat)headers.push('Authorization','Bearer '+seat.token);
  const req=request(root+path,{method:'POST',headers,signal:AbortSignal.timeout(6000)},res=>{
   let text='';
   res.setEncoding('utf8');
   res.on('data',chunk=>{text+=chunk;});
   res.on('error',reject);
   res.on('end',()=>{try{resolve({status:res.statusCode,body:JSON.parse(text)});}catch(error){reject(error);}});
  });
  req.on('error',reject);
  req.end(body);
 });

 const join=async (data,account)=>{
  const result=await post('/room',data,account?['X-Test-Account',String(account)]:[]);
  assert.equal(result.status,201);
  return result.body;
 };

 async function watch(seat){
  const disconnect=new AbortController();
  const response=await fetch(root+pathFor(seat,'stream'),{
   headers:{Authorization:'Bearer '+seat.token},
   signal:AbortSignal.any([controller.signal,disconnect.signal,AbortSignal.timeout(7000)])
  });
  assert.equal(response.status,200);
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let text='';
  return {
   drop:()=>disconnect.abort(),
   async until(condition){
    for(;;){
     const boundary=text.indexOf('\n\n');
     if(boundary<0){const {value,done}=await reader.read();assert.equal(done,false);text+=decoder.decode(value,{stream:true});continue;}
     const [event,data]=text.slice(0,boundary).split('\n');text=text.slice(boundary+2);
     if(event==='event: heartbeat'){
      const {proof}=JSON.parse(data.slice(6));
      await post(pathFor(seat,'heartbeat'),{proof},[],seat);
     }
     if(event!=='event: snapshot')continue;
     const round=JSON.parse(data.slice(6)).round;
     if(condition(round))return round;
    }
   }
  };
 }
 return {post,join,watch,calls,root,start:(seat,raw=[])=>post(pathFor(seat,'start-round'),{},raw,seat)};
}

const rejected={status:409,body:{error:'roster_changed'}};

test('guard uses live seats, blocks stale join/drop and invalid headers before eligibility, and starts on fresh token',async t=>{
 const app=await boot(t);
 const host=await app.join({mode:'timed',roomAccess:'open'},7);
 const hostStream=await app.watch(host);
 const first=(await hostStream.until(r=>r.phase==='waiting'&&r.lobby?.startSeats===1)).lobby;
 assert.match(first.startRoster,roster);

 const guest=await app.join({code:host.room},8);
 const reserved=(await hostStream.until(r=>r.lobby?.connecting?.includes(guest.id))).lobby;
 assert.equal(reserved.startSeats,1);
 assert.equal(reserved.startRoster,first.startRoster);

 const guestStream=await app.watch(guest);
 const pair=(await hostStream.until(r=>r.phase==='waiting'&&r.lobby?.startSeats===2)).lobby;
 assert.match(pair.startRoster,roster);
 assert.notEqual(pair.startRoster,first.startRoster);
 const directory=JSON.stringify(await (await fetch(app.root+'/rooms')).json());
 assert.ok(directory.includes(host.room));
 assert.ok(!directory.includes(pair.startRoster)&&!directory.includes('startRoster')&&!directory.includes('startSeats'));

 assert.deepEqual(await app.start(host,[header,first.startRoster]),rejected);
 for(const invalid of [[header,''],[header,'nope'],[header,pair.startRoster+','+pair.startRoster],
   [header,pair.startRoster,header.toLowerCase(),pair.startRoster]]){
  assert.deepEqual(await app.start(host,invalid),rejected);
 }

 guestStream.drop(); // Keep the seat reservation; only its stream is gone.
 const alone=(await hostStream.until(r=>r.lobby?.disconnected?.includes(guest.id))).lobby;
 assert.equal(alone.startSeats,1);
 assert.equal(alone.startRoster,first.startRoster);
 assert.deepEqual(await app.start(host,[header,pair.startRoster]),rejected);
 assert.deepEqual(app.calls,{eligibility:0,preparations:[]});

 const started=await app.start(host,[header,alone.startRoster]);
 assert.equal(started.status,200);
 assert.equal(started.body.round.number,1);
 assert.equal(started.body.round.phase,'countdown');
 assert.equal(app.calls.eligibility,1);
 assert.deepEqual(app.calls.preparations.map(p=>p.roster),[[{seat:host.id,account:7}]]);
 const active=await hostStream.until(r=>r.phase==='active');
 assert.equal(active.lobby?.startRoster,undefined);
 const finished=await hostStream.until(r=>r.phase==='finished'&&r.lobby?.startSeats===1);
 assert.match(finished.lobby.startRoster,roster);
 assert.notEqual(finished.lobby.startRoster,alone.startRoster);
 assert.deepEqual(await app.start(host,[header,alone.startRoster]),rejected);
 assert.equal(app.calls.eligibility,1);
});

test('legacy ordinary start omits the header; training and quick remain outside the guard',async t=>{
 const app=await boot(t);
 const host=await app.join({mode:'timed'},7);
 const hostStream=await app.watch(host);
 await hostStream.until(r=>r.phase==='waiting'&&r.lobby?.startSeats===1);
 assert.equal((await app.start(host)).status,200);

 const trainer=await app.join({mode:'training'},7);
 const trainerStream=await app.watch(trainer);
 assert.equal((await trainerStream.until(r=>r.phase==='waiting')).lobby?.startRoster,undefined);
 assert.equal((await app.start(trainer,[header,'not-a-token'])).status,200);
 const quick=await app.join({mode:'quick'},7);
 const quickStream=await app.watch(quick);
 assert.equal((await quickStream.until(r=>r.phase==='waiting')).lobby?.startRoster,undefined);
 assert.deepEqual(await app.start(quick,[header,'not-a-token']),{status:409,body:{error:'auto_start'}});
 assert.equal(app.calls.eligibility,1);
 assert.equal(app.calls.preparations.length,1);
});
