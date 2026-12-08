import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRankedSimulation,RANKED_ACTIVE_TICKS,RANKED_COUNTDOWN_TICKS,RANKED_TICK_HZ,
} from '../ranked-simulation.mjs';
import {rankedMmrSettlement,RANKED_RULES} from '../ranked-policy.mjs';

const players=[
  {accountId:7,rating:1000,revision:0,ready:true,nick:'Seven'},
  {accountId:3,rating:1000,revision:0,ready:true,nick:'Three'},
];
const make=(seed=0,now=0)=>createRankedSimulation({seed,now,players});
const interval=1000/RANKED_TICK_HZ;
function activate(s,start=0){
  let at=start;
  for(let i=0;i<RANKED_COUNTDOWN_TICKS;i++)s.advance(at+=interval);
  assert.equal(s.snapshot().phase,'active');
  return at;
}
const command=(seat,seq,angle=0)=>({accountId:seat.accountId,seatId:seat.seatId,seq,angle});
const presence=(accountId,connected)=>({accountId,connected});

test('ranked room requires two distinct confirmed ready accounts and an explicit uint32 seed',()=>{
  assert.throws(()=>createRankedSimulation({seed:-1,now:0,players}),/invalid_ranked_seed/);
  assert.throws(()=>createRankedSimulation({seed:0x100000000,now:0,players}),/invalid_ranked_seed/);
  assert.throws(()=>createRankedSimulation({seed:0,now:0,players:[players[0],{...players[1],ready:false}]}),/invalid_ranked_ready/);
  assert.throws(()=>createRankedSimulation({seed:0,now:0,players:[players[0],players[0]]}),/duplicate_ranked_account/);
  assert.throws(()=>createRankedSimulation({seed:0,now:0,players:[players[0],{...players[1],accountId:0}]}),/invalid_ranked_player/);
  const a=make(),b=createRankedSimulation({seed:0,now:0,players:[...players].reverse()});
  const sa=a.snapshot(),sb=b.snapshot();
  assert.equal(sa.arena,'night');
  assert.equal(sa.training,false);
  assert.equal(sa.mode,'ranked_duel');
  assert.equal(sa.ruleVersion,RANKED_RULES.version);
  assert.equal(sa.players.length,2);
  assert.equal(sa.bonuses,undefined);assert.equal(sa.portals,undefined);
  assert(sa.players.every(p=>!p.bot&&!p.shield&&!p.boost&&!Object.hasOwn(p,'token')));
  assert.deepEqual(a.seats.map(p=>p.accountId),[3,7]);
  assert.deepEqual(sa.food,sb.food);
  assert.deepEqual(sa.players.map(({x,y,nick})=>[x,y,nick]),sb.players.map(({x,y,nick})=>[x,y,nick]));
  assert.notDeepEqual(a.seats,b.seats);
  assert(Object.isFrozen(a.seats)&&Object.isFrozen(a.seats[0]));
});

test('75 countdown ticks, no fast-forward by elapsed time, and authenticated sequenced steering affects real movement',()=>{
  const s=make(),[p,opponent]=s.seats;
  const initial=s.snapshot();
  assert.equal(s.input(command(p,1),0),'disabled');
  s.advance(20_000); // A 20 s scheduling gap is still one count-in step.
  for(let i=1;i<RANKED_COUNTDOWN_TICKS-1;i++)s.advance(20_000+i*interval);
  assert.equal(s.snapshot().countdownTicksLeft,1);
  assert.deepEqual(s.snapshot().players,initial.players);
  assert.equal(s.snapshot().tick,0);
  const at=20_000+(RANKED_COUNTDOWN_TICKS-1)*interval;
  assert.equal(s.input(command(p,1),at),'disabled');
  s.advance(at);
  assert.equal(s.snapshot().phase,'active');
  assert.equal(s.snapshot().activeTicks,0);
  assert.equal(s.snapshot().tick,0);
  assert.equal(s.input({...command(p,1),seatId:opponent.seatId},at),'seat_mismatch');
  assert.equal(s.input({...command(p,1),boost:true},at),'invalid');
  assert.equal(s.input({...command(p,1),x:0},at),'invalid');
  assert.equal(s.input(command(p,1,Math.PI/2),at),'ok');
  assert.equal(s.input(command(p,1,-1),at),'stale');
  assert.equal(s.input(command(p,2,0),at-1),'invalid');
  s.advance(at+20_000);
  const playing=s.snapshot();
  assert.equal(playing.activeTicks,1);
  assert.equal(playing.tick,1);
  assert.equal(playing.activeTicksLeft,1499);
  const own=playing.players.find(r=>r.id===p.seatId);
  assert.equal(own.ack,1);
  assert.equal(own.boost,false);
  assert(own.heading>0);
  assert(own.y>initial.players.find(r=>r.id===p.seatId).y);
  assert.throws(()=>s.advance(at),/invalid_ranked_time/);
  assert.throws(()=>s.advance(at+20_040,{presence:[presence(3,false),presence(3,true)]}),/invalid_ranked_presence/);
  assert.equal(s.snapshot().activeTicks,1);
});

test('stock wall collisions finalize a survivor win or a simultaneous-death draw and freeze all match state',()=>{
  for(const [seed,winner,cause,deaths] of [[0,3,'eliminated',1],[106,null,'simultaneous_death',2]]){
    const s=make(seed);
    let at=activate(s);
    while(s.advance(at+=interval)==='active'&&at<14_000){}
    const finish=s.snapshot(),state=s.policyState();
    assert.equal(finish.phase,'finished');
    assert.deepEqual(finish.result,{kind:'rated',cause,winnerAccountId:winner});
    assert.equal(finish.players.filter(p=>!p.alive&&p.defeat==='wall').length,deaths);
    assert.equal(s.input(command(s.seats[0],1),at),'disabled');
    assert.equal(s.advance(at+30_000,{authorityLost:true}),'finished');
    assert.strictEqual(s.snapshot(),finish);
    assert.strictEqual(s.policyState(),state);
    assert(Object.isFrozen(finish.players)&&Object.isFrozen(finish.players[0].body[0]));
    assert.throws(()=>{finish.players[0].score=999;},TypeError);
  }
});

test('authoritative food score or a tie after exactly 1500 real arena ticks',()=>{
  for(const [seed,winner,score] of [[0,null,[0,0]],[2,7,[0,1]]]){
    const s=make(seed);
    let at=activate(s);
    for(let i=0;i<RANKED_ACTIVE_TICKS;i++){
      if(i%2===0){
        // Tight circles stay away from walls/each other, without bypassing
        // collision or food collection. Both players get identical inputs.
        const turn=(i+1)*.18,angle=Math.atan2(Math.sin(turn),Math.cos(turn));
        for(const seat of s.seats)assert.equal(s.input(command(seat,i+1,angle),at),'ok');
      }
      const phase=s.advance(at+=interval);
      assert.equal(phase,i===RANKED_ACTIVE_TICKS-1?'finished':'active');
    }
    const finish=s.snapshot();
    assert.deepEqual(finish.result,{kind:'rated',cause:'time',winnerAccountId:winner});
    assert.deepEqual(finish.players.map(p=>p.score),score);
    assert(finish.players.every(p=>p.alive));
    assert.equal(finish.tick,RANKED_ACTIVE_TICKS);
    assert.equal(finish.activeTicksLeft,0);
  }
});

test('ranked transport observations are ordered with authoritative physics; disconnected players cannot issue inputs',()=>{
  const s=make();
  let at=activate(s);
  s.advance(at+=40,{presence:[presence(7,false)]});
  const start=s.snapshot().players.find(p=>p.id===s.seats[1].seatId);
  assert.equal(s.input(command(s.seats[1],1),at),'disabled');
  s.advance(at+10_000);
  assert(s.snapshot().players.find(p=>p.id===start.id).x>start.x);
  // Missed timer processing does not let a later physics step override a
  // deadline already reached at the last confirmed monotonic timestamp.
  const before=s.snapshot().tick;
  s.advance(at+15_001);
  assert.equal(s.snapshot().tick,before);
  assert.deepEqual(s.snapshot().result,{kind:'rated',cause:'forfeit_disconnect',winnerAccountId:3});

  const reconnect=make();
  at=activate(reconnect);
  reconnect.advance(at+=40,{presence:[presence(7,false)]});
  reconnect.advance(at+14_999,{presence:[presence(7,true)]});
  assert.equal(reconnect.input(command(reconnect.seats[1],1),at+14_999),'ok');
  reconnect.advance(at+15_040);
  assert.equal(reconnect.snapshot().result,null);
  reconnect.advance(at+15_080,{leaveAccountId:3});
  assert.deepEqual(reconnect.snapshot().result,{kind:'rated',cause:'forfeit_leave',winnerAccountId:7});
});

test('two absent players can void without a rating; pre-active disconnection or authority loss aborts without scoring',()=>{
  const disconnected=make();
  let at=activate(disconnected);
  disconnected.advance(at+=40,{presence:[presence(3,false),presence(7,false)]});
  disconnected.advance(at+15_001);
  assert.deepEqual(disconnected.snapshot().result,{kind:'void',cause:'double_disconnect_void',winnerAccountId:null});
  assert.equal(rankedMmrSettlement(disconnected.policyState()),null);
  for(const event of [{presence:[presence(7,false)]},{leaveAccountId:7},{authorityLost:true}]){
    const s=make();
    s.advance(40,event);
    assert.deepEqual(s.snapshot().result,{kind:'aborted',cause:'technical_abort',winnerAccountId:null});
    assert.equal(s.snapshot().tick,0);
    assert.equal(rankedMmrSettlement(s.policyState()),null);
  }
  const lost=make();
  at=activate(lost);
  lost.advance(at+40,{authorityLost:true});
  assert.equal(lost.snapshot().tick,0);
  assert.equal(lost.snapshot().result.kind,'aborted');
});
