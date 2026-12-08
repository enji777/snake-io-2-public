import test from 'node:test';
import assert from 'node:assert/strict';
import {addPlayer,makeRoom,snapshot,step} from '../game.mjs';
import {createRound,startRound,tickRound} from '../round.mjs';

const own=(room,p)=>snapshot(room).players.find(x=>x.id===p.id);
function setup(wide=true,training=true){
  const room=makeRoom('PTLTST','night',training,wide);
  const player=addPlayer(room,'Local portal fixture');
  player.streams.add(1);
  room.round=createRound({seconds:55,countdown:.04});
  assert.equal(startRound(room,player,42),'ok');
  return {room,player,tick:()=>tickRound(room,()=>step(room)),bots:[...room.bots.values()]};
}
function activate({tick}){tick();tick();}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function put(p,x,y,{heading=0,body=[],shield=0}={}){
  Object.assign(p,{x,y,heading,turn:heading,spin:0,boost:false,shield,travel:0,body,alive:true});
}
function avoidFood(room,b){
  room.food=room.food.map((p,i)=>({...p,x:1400+i%20,y:950}));
  if(b)room.food[0]={id:room.food[0].id,x:b.x,y:b.y};
}
function gate(f,name){return f.room.portals.gates.find(g=>g.id===name);}

test('wide portal translates head and complete trail without changing score, direction or eating exit food during the crossing',()=>{
  const f=setup(),{room,player,tick}=f;
  assert.equal(snapshot(room).portals,undefined);
  room.bots.clear();
  activate(f);
  assert.deepEqual(snapshot(room).portals.map(p=>p.id),['a','b']);
  const a=gate(f,'a'),b=gate(f,'b');
  assert.ok(dist(a,b)>250);
  assert.equal(own(room,player).portalHop,undefined);
  const heading=Math.PI/4;
  const body=Array.from({length:12},(_,i)=>({x:a.x-i*2.9,y:a.y-i*2.9}));
  put(player,a.x,a.y,{heading,body});
  player.bodySerial=97;player.score=9;
  avoidFood(room,b);
  tick();
  assert.equal(own(room,player).portalSerial,1);
  assert.deepEqual(own(room,player).portalHop,{from:'a',to:'b'});
  assert.equal(player.alive,true);
  assert.equal(player.heading,heading);
  assert.equal(player.turn,heading);
  assert.equal(player.bodySerial,97);
  assert.equal(player.score,9);
  assert.equal(dist(player,b),0);
  assert.equal(player.body.length,12);
  const stepX=5.28*Math.cos(heading),stepY=5.28*Math.sin(heading);
  for(const [i,p] of player.body.entries()){
    const translated={x:body[i].x+b.x-a.x-stepX,y:body[i].y+b.y-a.y-stepY};
    assert.ok(dist(p,translated)<1e-8,`translated segment ${i} in a rigid chain`);
  }
  assert.ok(room.food.some(p=>dist(p,b)===0),'exit food remains for the next regular tick');
  assert.equal(room.portals.cooldownMs,800);
});

test('portal remains disarmed during cooldown and any continuous linger; both ends still work after an actual clear',()=>{
  const f=setup(),{room,player,tick}=f;
  room.bots.clear();activate(f);avoidFood(room);
  const a=gate(f,'a'),b=gate(f,'b');
  put(player,a.x,a.y);tick();
  assert.equal(own(room,player).portalSerial,1);
  // Clearing during cooldown is not enough to re-enter immediately.
  put(player,b.x+45,b.y);tick();
  assert.equal(room.portals.latched,false);
  put(player,b.x,b.y);tick();
  assert.ok(dist(player,b)<7);
  assert.equal(own(room,player).portalSerial,1);
  assert.deepEqual(own(room,player).portalHop,{from:'a',to:'b'});
  // Once the cooldown has expired, a return from the second gate must use the first.
  for(let i=0;i<20;i++){put(player,b.x+45,b.y);tick();}
  put(player,b.x,b.y);tick();
  assert.equal(own(room,player).portalSerial,2);
  assert.deepEqual(own(room,player).portalHop,{from:'b',to:'a'});
  assert.equal(dist(player,a),0);
  // In contrast no number of cooldown ticks inside the same gate will ping-pong.
  for(let i=0;i<23;i++){
    put(player,a.x,a.y);tick();
    assert.equal(own(room,player).portalSerial,2);
  }
  assert.equal(room.portals.cooldownMs,0);
  assert.equal(room.portals.latched,true);
  assert.deepEqual(own(room,player).portalHop,{from:'b',to:'a'});
  put(player,a.x+45,a.y);tick();
  put(player,a.x,a.y);tick();
  assert.equal(own(room,player).portalSerial,3);
  assert.deepEqual(own(room,player).portalHop,{from:'a',to:'b'});
  assert.equal(dist(player,b),0);
});

test('unsafe wall, live head and live body exits do not teleport or start a cooldown, then safe retry works',()=>{
  for(const obstacle of ['tail-at-wall','head','body']){
    const f=setup(),{room,player,tick,bots}=f;
    activate(f);avoidFood(room);
    const a=gate(f,'a'),b=gate(f,'b');
    const original={...b};
    const body=Array.from({length:12},(_,i)=>({x:a.x-i*5,y:a.y}));
    // Shield does not allow exiting into an occupied bot.
    if(obstacle==='tail-at-wall'){
      b.x=40;
      room.bots.clear();
    }else{
      const block=obstacle==='head'?b:{x:b.x-48,y:b.y};
      const distant={x:b.x+125,y:b.y};
      put(bots[0],obstacle==='head'?b.x:distant.x,obstacle==='head'?b.y:distant.y,
          {shield:45,body:obstacle==='body'?Array.from({length:12},()=>({...block})):[]});
      put(bots[1],112,105,{shield:45});
    }
    put(player,a.x,a.y,{body,shield:45});
    tick();
    assert.equal(own(room,player).portalSerial,undefined,obstacle);
    assert.equal(own(room,player).portalHop,undefined,obstacle);
    assert.ok(dist(player,a)<7,obstacle);
    assert.equal(room.portals.cooldownMs,0);
    assert.equal(room.portals.latched,false);
    Object.assign(b,original);room.bots.clear();
    put(player,a.x,a.y,{body,shield:45});tick();
    assert.equal(own(room,player).portalSerial,1,obstacle);
    assert.equal(dist(player,b),0);
  }
});

test('bots cannot use the portals; lives and rounds do not inherit portals or a teleport marker',()=>{
  const f=setup(),{room,player,tick,bots}=f;
  activate(f);avoidFood(room);
  const a=gate(f,'a');
  put(player,780,780,{shield:45});
  put(bots[0],a.x,a.y,{shield:45});tick();
  assert.ok(dist(bots[0],a)<7);
  assert.equal(own(room,bots[0]).portalSerial,undefined);
  assert.equal(own(room,bots[0]).portalHop,undefined);
  assert.equal(room.portals.serial,0);
  room.bots.clear();
  put(player,a.x,a.y,{shield:45});tick();
  assert.equal(own(room,player).portalSerial,1);
  put(player,1527,528);tick();
  assert.equal(own(room,player).alive,false);
  assert.equal(own(room,player).portalSerial,undefined);
  assert.equal(own(room,player).portalHop,undefined);
  assert.equal(room.portals.hop,null);
  assert.equal(room.portals.gates.length,0);
  room.round.until=room.tick+1;tick();
  assert.equal(snapshot(room).portals,undefined);
  assert.equal(startRound(room,player,42),'ok');
  assert.equal(snapshot(room).portals,undefined);
  activate(f);
  assert.equal(snapshot(room).portals.length,2);
  assert.equal(own(room,player).portalSerial,undefined);
  assert.equal(own(room,player).portalHop,undefined);
});

test('standard modes retain original motion and packets without gate or serial fields',()=>{
  for(const [wide,training] of [[false,false],[false,true],[true,false]]){
    const f=setup(wide,training),{room,player,tick}=f;
    room.bots.clear();activate(f);avoidFood(room);
    put(player,400,328);
    tick();
    assert.equal(player.x,405.28);
    assert.equal(player.y,328);
    assert.ok(!Object.hasOwn(room,'portals'));
    assert.ok(!Object.hasOwn(snapshot(room),'portals'));
    assert.ok(!Object.hasOwn(own(room,player),'portalSerial'));
    assert.ok(!Object.hasOwn(own(room,player),'portalHop'));
  }
});


test('only a live wide owner publishes a valid last hop; the detached payload cannot change the route',()=>{
  const f=setup(),{room,player,tick,bots}=f;
  activate(f);avoidFood(room);
  const a=gate(f,'a');
  const other=addPlayer(room,'Non-owner fixture');
  put(other,87,92,{shield:45});
  put(bots[0],94,207,{shield:45});
  put(bots[1],99,315,{shield:45});
  put(player,a.x,a.y,{shield:45});tick();
  const authored=own(room,player).portalHop;
  assert.deepEqual(authored,{from:'a',to:'b'});
  assert.ok(bots.every(bot=>own(room,bot).portalHop===undefined));
  assert.equal(own(room,other).alive,true);
  assert.equal(own(room,other).portalHop,undefined);
  authored.to='a';
  assert.deepEqual(own(room,player).portalHop,{from:'a',to:'b'});
  for(const hop of [{from:'a',to:'a'},{from:'unknown',to:'b'},null]){
    room.portals.hop=hop;
    const frame=own(room,player);
    assert.equal(frame.portalSerial,1,'legacy serial remains independent of optional direction');
    assert.equal(frame.portalHop,undefined);
  }
});
