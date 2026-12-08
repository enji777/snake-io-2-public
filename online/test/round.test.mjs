import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeRoom,addPlayer} from '../game.mjs';
import {createRound,startRound,tickRound,roundView} from '../round.mjs';
import {makeServer} from '../server.mjs';

test('timed score is authoritative, tied scores share place and final stays immutable',()=>{
 const room=makeRoom('ABC234'),a=addPlayer(room,'А'),b=addPlayer(room,'Б');
 room.round=createRound({seconds:.08,countdown:.04});
 a.streams.add(1);b.streams.add(2);
 assert.equal(startRound(room,b),'not_host');
 assert.equal(startRound(room,a),'ok');
 assert.equal(startRound(room,a),'round_already_started');
 tickRound(room,()=>assert.fail('countdown must freeze physics'));
 assert.equal(roundView(room).phase,'active');
 for(let i=0;i<2;i++)tickRound(room,()=>{room.tick++;a.score=4;b.score=4});
 const done=roundView(room);
 assert.equal(done.phase,'finished');assert.equal(done.cause,'time');
 assert.deepEqual(done.ranking.map(p=>[p.rank,p.score]),[[1,4],[1,4]]);
 tickRound(room,()=>assert.fail('finished must freeze physics'));
 assert.deepEqual(roundView(room),done);
 assert.equal(startRound(room,a),'ok');
 assert.equal(roundView(room).number,2);
 assert.equal(a.score,0);assert.equal(b.score,0);
});
test('solo elimination ends the round with one result',()=>{
 const room=makeRoom('ABC234'),a=addPlayer(room,'Один');
 room.round=createRound({seconds:60,countdown:.04});a.streams.add(1);
 startRound(room,a);tickRound(room,()=>{});
 tickRound(room,()=>{a.alive=false;a.score=7;room.tick++});
 const done=roundView(room);assert.equal(done.phase,'finished');assert.equal(done.cause,'eliminated');assert.equal(done.ranking[0].score,7);
});
test('two actual HTTP guests share the same timed result and can start next round',async t=>{
 const s=makeServer({roundOptions:{seconds:.24,countdown:.08}});s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.stop());
 const base='http://127.0.0.1:'+s.address().port;
 const join=(nick,code)=>fetch(base+'/room',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nick,code,mode:'timed'})});
 const a=await (await join('А')).json(),b=await (await join('Б',a.room)).json();
 const at=(p,op,method='POST',data)=>fetch(base+'/room/'+p.room+'/'+op,{method,headers:{authorization:'Bearer '+p.token,...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(6000)});
 const watch=async p=>{
  const r=await at(p,'stream','GET');assert.equal(r.status,200);
  const read=r.body.getReader(),d=new TextDecoder();let q='',ready=false;
  async function phase(want,n){
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await read.read();assert.ok(!done);q+=d.decode(value,{stream:true});continue}
    const e=q.slice(0,i);q=q.slice(i+2);if(!e.startsWith('event: snapshot'))continue;
    const frame=JSON.parse(e.split('\ndata: ')[1]);if(frame.round?.phase===want&&(n===undefined||frame.round.number===n))return frame;
   }
  }
  return {phase,stop:()=>read.cancel()};
 };
 const [sa,sb]=await Promise.all([watch(a),watch(b)]);await Promise.all([sa.phase('waiting'),sb.phase('waiting')]);
 assert.equal((await at(b,'start-round')).status,403);
 assert.equal((await at(a,'start-round')).status,200);
 assert.equal((await join('Поздний',a.room)).status,409);
 assert.equal((await at(a,'respawn')).status,409);
 await Promise.all([sa.phase('countdown'),sb.phase('countdown')]);
 await Promise.all([sa.phase('active'),sb.phase('active')]);
 const [finalA,finalB]=await Promise.all([sa.phase('finished',1),sb.phase('finished',1)]);
 assert.deepEqual(finalA.round.ranking,finalB.round.ranking);assert.equal(finalA.round.ranking.length,2);
 assert.equal((await at(a,'start-round')).status,200);
 assert.equal((await sa.phase('countdown',2)).round.number,2);
 await Promise.all([sa.stop(),sb.stop()]);
});
