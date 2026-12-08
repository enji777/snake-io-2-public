import test from 'node:test';
import assert from 'node:assert/strict';
import {addPlayer,makeRoom,snapshot,step} from '../game.mjs';
import {createRound,startRound,tickRound} from '../round.mjs';

const own=(room,p)=>snapshot(room).players.find(x=>x.id===p.id);
const magnets=room=>snapshot(room).bonuses?.filter(b=>b.kind==='magnet');
function setup(wide=true,training=true){
  const room=makeRoom('MGTST1','night',training,wide);
  const player=addPlayer(room,'Local magnet fixture');
  player.streams.add(1);
  room.round=createRound({seconds:55,countdown:.04});
  assert.equal(startRound(room,player,42),'ok');
  return {room,player,tick:()=>tickRound(room,()=>step(room))};
}

test('wide round spawns a single magnet, only the human can collect, and the next round starts clean',()=>{
  const {room,player,tick}=setup();
  assert.equal(room.round.phase,'countdown');
  assert.equal(magnets(room),undefined);
  tick();tick();
  const first=magnets(room);
  assert.equal(first.length,1);
  const b=first[0];
  assert.equal(b.kind,'magnet');
  assert.ok(Math.hypot(b.x-player.x,b.y-player.y)>80,'visible before the player reaches it');
  const bot=room.bots.values().next().value;
  Object.assign(bot,{x:b.x,y:b.y,turn:0,heading:0,shield:45});
  tick();
  assert.deepEqual(magnets(room),first);
  assert.ok(snapshot(room).players.filter(p=>p.bot).every(p=>!Object.hasOwn(p,'magnetMs')));
  room.bots.clear();
  Object.assign(player,{x:b.x,y:b.y,turn:0,heading:0,shield:45});
  tick();
  assert.deepEqual(magnets(room),[]);
  assert.equal(own(room,player).magnetMs,6000);
  // A replay of the exact round cannot respawn a duplicate.
  tick();
  assert.deepEqual(magnets(room),[]);
  assert.equal(own(room,player).magnetMs,5960);
  room.round.until=room.tick+1;
  tick();
  assert.equal(room.round.phase,'finished');
  assert.equal(magnets(room),undefined);
  assert.equal(own(room,player).magnetMs,undefined);
  assert.equal(startRound(room,player,42),'ok');
  assert.equal(magnets(room),undefined);
  tick();tick();
  assert.equal(magnets(room).length,1);
  assert.equal(own(room,player).magnetMs,undefined);
});

test('magnet moves nearby pellets, leaves distant ones still, and stops after six simulation seconds',()=>{
  const {room,player,tick}=setup();
  room.bots.clear();tick();tick();
  const b=magnets(room)[0];
  Object.assign(player,{x:b.x,y:b.y,heading:0,turn:0,shield:45});
  const near={id:1001,x:player.x+66,y:player.y+40},far={id:1002,x:player.x-180,y:player.y};
  room.food.splice(0,2,near,far);
  const initialNear={...near}, initialFar={...far};
  const tint=snapshot(room).foodTints[0];
  tick();
  const moved=snapshot(room);
  assert.equal(moved.food.length,moved.foodTints.length);
  assert.equal(moved.foodTints[room.food.indexOf(near)],tint);
  assert.ok(moved.foodTints.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=4));
  assert.equal(own(room,player).magnetMs,6000);
  assert.ok(Math.hypot(near.x-player.x,near.y-player.y)<Math.hypot(initialNear.x-player.x,initialNear.y-player.y));
  assert.deepEqual(far,initialFar);
  assert.ok(room.food.includes(near),'no long-range teleport or automatic score');
  // Keep the controlled simulation actor at the world center between ticks.
  // Position changes here are setup only; collection still executes in step().
  for(let i=0;i<149;i++){
    Object.assign(player,{x:768,y:528,heading:0,turn:0});
    tick();
  }
  assert.equal(own(room,player).magnetMs,40);
  Object.assign(player,{x:768,y:528,heading:0,turn:0});
  const fresh={id:1003,x:820,y:528};
  room.food.splice(0,1,fresh);
  tick();
  assert.equal(own(room,player).magnetMs,undefined);
  assert.equal(fresh.x,820);
  assert.deepEqual(magnets(room),[]);
});

test('standard modes do not get bonus packet fields; the wide option cannot leak into ordinary matches',()=>{
  for(const [wide,training] of [[false,false],[false,true],[true,false]]){
    const {room,player,tick}=setup(wide,training);
    tick();tick();
    assert.equal(room.round.phase,'active');
    assert.equal(snapshot(room).world.width,1024);
    assert.ok(!Object.hasOwn(snapshot(room),'bonuses'));
    assert.ok(!Object.hasOwn(snapshot(room),'foodTints'));
    assert.ok(!Object.hasOwn(own(room,player),'magnetMs'));
    assert.ok(!Object.hasOwn(room,'magnet'));
  }
});

test('owner death clears either an uncollected magnet or its active effect',()=>{
  for(const collected of [false,true]){
    const {room,player,tick}=setup();
    tick();tick();
    const b=magnets(room)[0];
    if(collected){
      Object.assign(player,{x:b.x,y:b.y,turn:0,heading:0,shield:45});
      tick();
      assert.equal(own(room,player).magnetMs,6000);
    }
    Object.assign(player,{x:1527,y:528,turn:0,heading:0,shield:45});
    tick();
    assert.equal(room.round.phase,'active','living bots still play');
    assert.equal(own(room,player).alive,false);
    assert.equal(own(room,player).magnetMs,undefined);
    assert.deepEqual(magnets(room),[]);
    tick();
    assert.deepEqual(magnets(room),[]);
  }
});
