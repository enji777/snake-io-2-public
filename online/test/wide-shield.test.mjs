import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';
import {addPlayer,makeRoom,snapshot,step} from '../game.mjs';
import {createRound,startRound,tickRound} from '../round.mjs';

const own=(room,p)=>snapshot(room).players.find(x=>x.id===p.id);
const bonuses=(room,kind)=>snapshot(room).bonuses?.filter(b=>b.kind===kind)??[];
function setup(wide=true,training=true){
  const room=makeRoom('SHLTST','night',training,wide);
  const player=addPlayer(room,'Local shield fixture');
  player.streams.add(1);
  room.round=createRound({seconds:55,countdown:.04});
  assert.equal(startRound(room,player,42),'ok');
  const tick=()=>tickRound(room,()=>step(room));
  const bots=[...room.bots.values()];
  return {room,player,tick,bots};
}
function activate({tick}){tick();tick();}
function put(player,x,y,body=[],shield=0){
  Object.assign(player,{x,y,heading:0,turn:0,spin:0,boost:false,shield,travel:0,body,alive:true});
}
function take(fixture){
  const {room,player,tick}=fixture;
  const pickup=bonuses(room,'shield')[0];
  assert.ok(pickup,'round has a shield');
  put(player,pickup.x,pickup.y,[],45);
  tick();
  assert.equal(own(room,player).bodyShield,true);
  assert.equal(bonuses(room,'shield').length,0);
}
function bodies(fixture,botsToContact=[],headContact=false){
  const {room,player,bots}=fixture;
  // This fixture isolates repeated body contact; let the separate portal
  // tests exercise leaving a contact by jumping out through a gate.
  const gates=snapshot(room).portals??[];
  const contact=[[768,528],[620,485],[710,615]].find(([x,y])=>
    gates.every(g=>Math.hypot(g.x-x-5.28,g.y-y)>45));
  assert.ok(contact,'body fixture is clear of portals');
  const [x,y]=contact;
  put(player,x,y);
  for(const [index,bot] of bots.entries()){
    const hx=headContact&&index===0?x:1100+index*100;
    const hy=headContact&&index===0?y:825;
    const q={x:hx,y:hy};
    const collision={x:x+5.28,y};
    const tail=botsToContact.includes(index)?collision:q;
    put(bot,hx,hy,[q,q,q,...Array.from({length:9},()=>({...tail}))]);
  }
}

test('wide-only shield spawns once beside magnet, remains human-only and resets each round',()=>{
  const f=setup(),{room,player,tick,bots}=f;
  assert.equal(snapshot(room).bonuses,undefined);
  activate(f);
  assert.equal(bonuses(room,'magnet').length,1);
  assert.equal(bonuses(room,'shield').length,1);
  const b=bonuses(room,'shield')[0];
  assert.ok(Math.hypot(b.x-player.x,b.y-player.y)>140);
  put(bots[0],b.x,b.y,[],45);
  tick();
  assert.deepEqual(bonuses(room,'shield'),[b]);
  assert.ok(snapshot(room).players.filter(p=>p.bot).every(p=>!Object.hasOwn(p,'bodyShield')&&!Object.hasOwn(p,'bodyShieldBrokenMs')));
  take(f);
  assert.equal(bonuses(room,'magnet').length,1);
  tick();
  assert.equal(bonuses(room,'shield').length,0);
  room.round.until=room.tick+1;
  tick();
  assert.equal(room.round.phase,'finished');
  assert.equal(own(room,player).bodyShield,undefined);
  assert.equal(own(room,player).bodyShieldBrokenMs,undefined);
  assert.equal(startRound(room,player,42),'ok');
  assert.equal(snapshot(room).bonuses,undefined);
  activate(f);
  assert.equal(bonuses(room,'shield').length,1);
  assert.equal(own(room,player).bodyShield,undefined);
});

test('one continuous body hit is blocked, but contact grace cannot refresh',()=>{
  const f=setup(),{room,player,tick}=f;
  activate(f);take(f);
  bodies(f,[0]);tick();
  assert.equal(own(room,player).alive,true);
  assert.equal(own(room,player).bodyShield,undefined);
  const broken=own(room,player).bodyShieldBrokenMs;
  assert.ok(broken>0&&broken<=360);
  bodies(f,[0]);tick();
  assert.equal(own(room,player).alive,true,'continuous first contact allows clearing the body');
  assert.ok(own(room,player).bodyShieldBrokenMs<broken);
  let extra=0;
  while(own(room,player).alive&&extra++<8){bodies(f,[0]);tick();}
  assert.equal(own(room,player).alive,false,'remaining on the body beyond the bounded grace is lethal');
  assert.ok(extra<=6,`grace did not refresh; extra steps ${extra}`);
});

test('continuity requires no gap and only the specific first enemy body',()=>{
  for(const mode of ['after-clear','second-body','simultaneous-bodies']){
    const f=setup(),{room,player,tick}=f;
    activate(f);take(f);
    if(mode==='simultaneous-bodies'){
      bodies(f,[0,1]);tick();
    }else{
      bodies(f,[0]);tick();
      assert.equal(own(room,player).alive,true);
      if(mode==='after-clear'){
        bodies(f,[]);tick();
        assert.equal(own(room,player).alive,true);
        bodies(f,[0]);tick();
      }else{
        bodies(f,[0,1]);tick();
      }
    }
    assert.equal(own(room,player).alive,false,mode);
    assert.equal(own(room,player).bodyShield,undefined);
  }
});

test('a charged shield never saves a wall or head collision, including simultaneous body contact',()=>{
  for(const mode of ['wall','head-and-body']){
    const f=setup(),{room,player,tick,bots}=f;
    activate(f);take(f);
    if(mode==='wall'){
      put(player,1527,528);
      put(bots[0],1000,825,[{x:1000,y:825},{x:1000,y:825},{x:1000,y:825},{x:1532,y:528}]);
    }else{
      bodies(f,[1],true);
    }
    tick();
    assert.equal(own(room,player).alive,false,mode);
    assert.equal(own(room,player).bodyShield,undefined);
    assert.equal(own(room,player).bodyShieldBrokenMs,undefined);
    if(mode==='head-and-body')assert.equal(own(room,bots[0]).alive,false);
  }
});

test('non-wide rooms have no shield protocol fields or grace for an ordinary body hit',()=>{
  for(const [wide,training] of [[false,false],[false,true],[true,false]]){
    const f=setup(wide,training),{room,player,tick}=f;
    activate(f);
    assert.equal(snapshot(room).bonuses,undefined);
    assert.equal(own(room,player).bodyShield,undefined);
    assert.equal(own(room,player).bodyShieldBrokenMs,undefined);
    if(training){
      put(player,400,328);
      const q={x:780,y:505},tail={x:405.28,y:328};
      put(f.bots[0],q.x,q.y,[q,q,q,...Array.from({length:9},()=>({...tail}))]);
      tick();
      assert.equal(own(room,player).alive,false);
    }
  }
});

test('a signed-in wide match with an actually collected shield still writes no coins or history',async t=>{
  const app=makeUnifiedServer({dbPath:':memory:',privateWideTraining:true,roundOptions:{seconds:2.5,countdown:.16}});
  const ready=once(app,'listening');
  app.listen(0,'127.0.0.1');
  await ready;
  t.after(()=>app.stop());
  const origin='http://127.0.0.1:'+app.address().port;
  const controller=new AbortController();
  t.after(()=>controller.abort());
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(7000)]);
  const call=(path,{body,headers={}}={})=>fetch(origin+path,{
    signal,headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...headers},
    method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)
  });
  const register=await call('/api/account/register',{body:{username:'ShieldFixture',password:'local-shield-fixture-pass'}});
  assert.equal(register.status,201);
  const cookie=register.headers.getSetCookie()[0].split(';')[0];
  const wide={'x-snake-wide-training':'1'};
  const create=await call('/room',{body:{mode:'training',practice:'wide'},headers:{...wide,cookie}});
  assert.equal(create.status,201);
  const seat=await create.json();
  const headers={...wide,authorization:'Bearer '+seat.token};
  const stream=await call('/room/'+seat.room+'/stream',{headers});
  assert.equal(stream.status,200);
  const begin=await call('/room/'+seat.room+'/start-round',{body:{},headers});
  assert.equal(begin.status,200);
  const reader=stream.body.getReader(),dec=new TextDecoder();
  let joined='',charged=false,finished=false;
  try{
    while(!finished){
      const n=joined.indexOf('\n\n');
      if(n<0){
        const {done,value}=await reader.read();
        assert.equal(done,false);
        joined+=dec.decode(value,{stream:true});
        continue;
      }
      const msg=joined.slice(0,n);joined=joined.slice(n+2);
      if(msg.startsWith('event: heartbeat\ndata: ')){
        const proof=JSON.parse(msg.slice('event: heartbeat\ndata: '.length));
        const ack=await call('/room/'+seat.room+'/heartbeat',{body:proof,headers});
        assert.equal(ack.status,200);
        await ack.arrayBuffer();
        continue;
      }
      if(!msg.startsWith('event: snapshot\ndata: '))continue;
      const frame=JSON.parse(msg.slice('event: snapshot\ndata: '.length));
      charged ||= frame.players.some(p=>p.id===seat.id&&p.bodyShield===true);
      finished=frame.round?.phase==='finished';
    }
    assert.ok(charged,'real default steering must meet the shield');
    const me=await (await call('/api/account/me',{headers:{cookie}})).json();
    assert.equal(me.balance,100);
    assert.deepEqual(me.recentMatches,[]);
    const h=await (await call('/api/account/history',{headers:{cookie}})).json();
    assert.deepEqual(h,{matches:[],nextCursor:null});
  }finally{
    controller.abort();
  }
});
