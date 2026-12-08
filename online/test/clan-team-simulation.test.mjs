import test from 'node:test';
import assert from 'node:assert/strict';
import {addPlayer,makeRoom,setClanTeamCollisionExemptions,step} from '../game.mjs';
import {CLAN_TEAM_RULES,createClanTeamSimulation} from '../clan-team-simulation.mjs';

const teams=[
  {clanId:'PrivateClanOne',players:[{accountId:2,nick:'Second',ready:true},{accountId:1,nick:'First',ready:true}]},
  {clanId:'PrivateClanTwo',players:[{accountId:4,nick:'Fourth',ready:true},{accountId:3,nick:'Third',ready:true}]},
];
const make=(seed=0,now=0,roster=teams)=>createClanTeamSimulation({seed,now,teams:roster});
const interval=1000/CLAN_TEAM_RULES.tickHz;
const cmd=({accountId,seatId},seq,angle=0)=>({accountId,seatId,seq,angle});
const locate=(s,index)=>s.snapshot().players.find(p=>p.id===s.seats[index].seatId);
const replacePlayer=(teamIndex,pIndex,value)=>teams.map((team,i)=>i===teamIndex?
  {...team,players:team.players.map((p,j)=>j===pIndex?value:p)}:team);
function activate(s,start=0){
  let at=start;
  for(let i=0;i<CLAN_TEAM_RULES.countdownTicks;i++)s.advance(at+=interval);
  assert.equal(s.snapshot().phase,'active');
  assert.equal(s.snapshot().activeTicks,0);
  return at;
}
function collisionFixture(mode='plain'){
  const room=makeRoom('collision-lab');
  const players=Array.from({length:4},(_,i)=>addPlayer(room,'Synthetic '+i,{deferSpawn:true}));
  // First two heads will meet in the same step. A made-up team property
  // must not activate any exemption in an ordinary room.
  const positions=[[300,250],[309,250],[640,420],[810,510]];
  players.forEach((p,i)=>{
    const [x,y]=positions[i];
    Object.assign(p,{x,y,heading:0,turn:0,boost:false,shield:0,alive:true,travel:0,bodySerial:0,
      team:'made-up-ally',body:Array.from({length:12},(_,b)=>({x:x-b*6,y}))});
  });
  const groupPair=mode==='opponents'?[[0,2],[1,3]]:[[0,1],[2,3]];
  if(mode!=='plain')setClanTeamCollisionExemptions(room,groupPair.map(group=>group.map(i=>players[i].id)));
  return {room,players};
}

test('clan team engine only accepts two distinct confirmed 2-account crews and keeps account binding private',()=>{
  assert.throws(()=>make(-1),/invalid_clan_team_seed/);
  assert.throws(()=>make(0,0,[teams[0]]),/invalid_clan_team_roster/);
  assert.throws(()=>make(0,0,[teams[0],{...teams[1],clanId:teams[0].clanId}]),/invalid_clan_team_clans/);
  assert.throws(()=>make(0,0,replacePlayer(1,0,teams[0].players[0])),/duplicate_clan_team_account/);
  assert.throws(()=>make(0,0,replacePlayer(1,0,{accountId:4,ready:false})),/invalid_clan_team_ready/);
  assert.throws(()=>make(0,0,replacePlayer(1,0,{accountId:0,ready:true})),/invalid_clan_team_ready/);
  const a=make(),b=make(0,0,teams.map(t=>({...t,players:[...t.players].reverse()})));
  const sa=a.snapshot(),sb=b.snapshot();
  assert.equal(sa.mode,'clan_scrimmage');assert.equal(sa.arena,'night');assert.equal(sa.training,false);
  assert.equal(sa.ruleVersion,CLAN_TEAM_RULES.version);
  assert.deepEqual(a.seats.map(s=>[s.accountId,s.team]),[[1,'amber'],[2,'amber'],[3,'mint'],[4,'mint']]);
  assert(sa.players.every(p=>!p.bot&&!p.shield&&!p.boost&&!Object.hasOwn(p,'accountId')&&!Object.hasOwn(p,'token')));
  assert.equal(sa.bonuses,undefined);assert.equal(sa.portals,undefined);
  assert(!JSON.stringify(sa).includes('PrivateClan'));
  assert.deepEqual(sa.teams.map(t=>[t.team,t.score]),[['amber',0],['mint',0]]);
  assert.deepEqual(sa.food,sb.food);
  assert.deepEqual(sa.players.map(({x,y,nick,team,color})=>[x,y,nick,team,color]),
                   sb.players.map(({x,y,nick,team,color})=>[x,y,nick,team,color]));
  assert(Object.isFrozen(a.seats)&&Object.isFrozen(a.seats[0]));
});

test('confirmed seats steer with increasing seq; countdown and active step cannot be sped up by duplicate clock calls',()=>{
  const s=make(),[p,ally]=s.seats;
  const initial=s.snapshot();
  assert.equal(s.input(cmd(p,1),0),'disabled');
  assert.equal(s.advance(39),'countdown');
  assert.equal(s.snapshot().countdownTicksLeft,75);
  s.advance(20_000); // A 20s jump is only one count-in step.
  for(let i=0;i<10;i++)s.advance(20_000);
  assert.equal(s.snapshot().countdownTicksLeft,74);
  let at=20_000;
  for(let i=1;i<75;i++)s.advance(at+=interval);
  assert.equal(s.snapshot().phase,'active');
  assert.deepEqual(s.snapshot().players,initial.players);
  assert.equal(s.snapshot().tick,0);
  assert.equal(s.input({...cmd(p,1),seatId:ally.seatId},at),'seat_mismatch');
  assert.equal(s.input({...cmd(p,1),boost:true},at),'invalid');
  assert.equal(s.input({...cmd(p,1),food:99},at),'invalid');
  assert.equal(s.input(cmd(p,1,Math.PI/2),at),'ok');
  assert.equal(s.input(cmd(p,1,0),at),'stale');
  s.advance(at+=30_000);
  assert.equal(s.snapshot().tick,1);
  assert.equal(locate(s,0).ack,1);
  assert(locate(s,0).heading>0);
  assert(locate(s,0).y>initial.players[0].y);
  assert.equal(s.snapshot().activeTicksLeft,2999);
  s.advance(at+39);
  assert.equal(s.snapshot().tick,1);
  assert.throws(()=>s.advance(at),/invalid_clan_team_time/);
});

test('stock collision exemption is scoped to an exact allied pair, never ordinary rooms or enemies',()=>{
  for(const [mode,alive] of [['plain',false],['allies',true],['opponents',false]]){
    const {room,players}=collisionFixture(mode);
    room.food=[{id:199,x:309,y:250}]; // Both heads in range; only one gets the pellet.
    step(room,1/25,40);
    assert.deepEqual(players.slice(0,2).map(p=>p.alive),[alive,alive]);
    assert.deepEqual(players.slice(0,2).map(p=>p.score),[1,0]);
    if(!alive)assert.deepEqual(players.slice(0,2).map(p=>p.defeat),['snake','snake']);
  }
  const {room,players}=collisionFixture();
  const ids=players.map(p=>p.id);
  assert.throws(()=>setClanTeamCollisionExemptions(room,[[ids[0],ids[1]],[ids[0],ids[3]]]),/invalid_clan_team_collision_setup/);
  room.training=true;
  assert.throws(()=>setClanTeamCollisionExemptions(room,[ids.slice(0,2),ids.slice(2)]),/invalid_clan_team_collision_setup/);
  // A body-only contact uses the same team rule. A wall stays lethal.
  for(const [mode,alive] of [['allies',true],['opponents',false]]){
    const {room,players}=collisionFixture(mode);
    const [p,q]=players;
    Object.assign(q,{x:380,y:250,body:Array.from({length:16},(_,i)=>({x:380-i*6,y:250}))});
    step(room,1/25,40);
    assert.equal(p.alive,alive);
    if(alive){
      p.x=1015;p.y=120;step(room,1/25,80);
      assert.equal(p.defeat,'wall');
    }
  }
});

test('the real clan engine passes through allies and still collides head-on with an enemy',()=>{
  for(const [ally,other,contactTick] of [[true,1,34],[false,2,44]]){
    const s=make();
    let at=activate(s);
    for(let i=0;i<contactTick;i++){
      const board=s.snapshot().players;
      if(i%2===0)for(const [a,b] of [[0,other],[other,0]]){
        const angle=Math.atan2(board[b].y-board[a].y,board[b].x-board[a].x);
        assert.equal(s.input(cmd(s.seats[a],i+1,angle),at),'ok');
      }
      assert.equal(s.advance(at+=interval),'active');
    }
    const a=locate(s,0),b=locate(s,other);
    assert(Math.hypot(a.x-b.x,a.y-b.y)<12.5);
    assert.equal(a.alive,ally);assert.equal(b.alive,ally);
    assert.equal(a.defeat,ally?undefined:'snake');
    assert.equal(b.defeat,ally?undefined:'snake');
  }
});

test('wall death respawns exactly 125 ticks later and carries team, previous eaten food and input seq',()=>{
  const s=make(4),p=s.seats[0];
  let at=activate(s);
  assert.equal(s.input(cmd(p,1),at),'ok');
  while(locate(s,0).alive)s.advance(at+=interval);
  const death=locate(s,0),teamBefore=s.snapshot().teams[0].score;
  assert.equal(s.snapshot().activeTicks,102);
  assert.equal(death.defeat,'wall');
  assert.equal(death.foodContribution,2);
  assert.equal(death.respawnTicksLeft,125);
  assert.equal(s.input(cmd(p,2),at),'disabled');
  for(let i=1;i<125;i++){
    s.advance(at+=interval);const dead=locate(s,0);
    assert.equal(dead.alive,false);assert.equal(dead.respawnTicksLeft,125-i);
    assert.equal(dead.foodContribution,2);
  }
  s.advance(at+=interval);
  const restored=locate(s,0);
  assert.equal(s.snapshot().activeTicks,227);
  assert.equal(restored.alive,true);assert.equal(restored.team,'amber');
  assert.equal(restored.color,death.color);assert.equal(restored.id,death.id);
  assert.equal(restored.foodContribution,2);assert.equal(restored.score,0);
  assert.equal(restored.respawnTicksLeft,null);assert.equal(restored.ack,1);
  assert(s.snapshot().teams[0].score>=teamBefore);
  assert.equal(s.input(cmd(p,1),at),'stale');
  assert.equal(s.input(cmd(p,2),at),'ok');
});

test('timed winner and tie use cumulative team food and are frozen after exactly 3000 active steps',()=>{
  for(const [seed,winner,totals] of [[4,'amber',[59,56]],[3,null,[56,56]],[2,'mint',[51,56]]]){
    const s=make(seed);
    let at=activate(s);
    for(let i=0;i<CLAN_TEAM_RULES.activeTicks;i++){
      assert.equal(s.advance(at+=interval),i===2999?'finished':'active');
      if(i<2999)assert.equal(s.snapshot().result,null);
    }
    const final=s.snapshot();
    assert.equal(final.activeTicks,3000);assert.equal(final.activeTicksLeft,0);
    assert.deepEqual(final.teams.map(t=>t.score),totals);
    assert.deepEqual(final.result,{cause:'time',winner,teams:final.teams});
    for(const t of final.teams)
      assert.equal(t.score,final.players.filter(p=>p.team===t.team).reduce((n,p)=>n+p.foodContribution,0));
    assert(final.players.every(p=>p.respawnTicksLeft===null));
    for(const field of ['coins','awards','rating','xp'])
      assert(!Object.hasOwn(final.result,field));
    assert(Object.isFrozen(final.result)&&Object.isFrozen(final.players[0].body));
    assert.throws(()=>{final.teams[0].score++;},TypeError);
    assert.equal(s.input(cmd(s.seats[0],1),at),'disabled');
    assert.equal(s.advance(at+60_000),'finished');
    assert.strictEqual(s.snapshot(),final);
  }
});
