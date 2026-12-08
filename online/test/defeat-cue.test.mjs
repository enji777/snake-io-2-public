import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {makeRoom,addPlayer,respawn,step,snapshot,expirePlayer} from '../game.mjs';
import {createRound,startRound} from '../round.mjs';
import * as wire2 from '../public/snapshot-wire-v2.js';
import * as wire3 from '../public/snapshot-wire-v3.js';

const own=(r,p)=>snapshot(r).players.find(q=>q.id===p.id);
function at(p,x,y,heading){
 Object.assign(p,{x,y,heading,turn:heading,spin:0,shield:0,boost:false,travel:0,body:[]});
}
test('physical wall defeat survives both compact codecs and clears after respawn',()=>{
 const room=makeRoom('ABC234'),p=addPlayer(room,'Wall');
 at(p,9,150,Math.PI);
 step(room);
 assert.equal(own(room,p).defeat,'wall');
 const frame=snapshot(room);
 for(const [wire,format] of [[wire2,wire2.COMPACT_SNAPSHOT_V2],[wire3,wire3.COMPACT_SNAPSHOT_V3]]){
  const packed=wire.encodeSnapshot(frame,format);
  assert.notEqual(packed,frame);
  assert.equal(wire.decodeSnapshot(packed).players[0].defeat,'wall');
 }
 assert.equal(respawn(room,p),true);
 assert.equal(Object.hasOwn(own(room,p),'defeat'),false);
});
test('opposing heads get a collision reason, not a wall or a score change',()=>{
 const room=makeRoom('ABC234'),a=addPlayer(room,'A'),b=addPlayer(room,'B');
 at(a,400,300,0);at(b,414,300,Math.PI);
 room.food=[];
 step(room);
 for(const p of [a,b]){
  assert.equal(own(room,p).defeat,'snake');
  assert.equal(p.alive,false);assert.equal(p.score,0);
 }
});
test('timeout, waiting players and the next countdown never inherit the previous defeat',()=>{
 const room=makeRoom('ABC234'),host=addPlayer(room,'Host'),next=addPlayer(room,'Next');
 room.round=createRound();
 host.streams.add({});
 assert.equal(startRound(room,host,17),'ok');
 assert.equal(Object.hasOwn(own(room,next),'defeat'),false);
 room.round.phase='active';
 expirePlayer(room,host);
 assert.equal(host.defeat,null);
 assert.equal(room.round.players.get(host.id).disconnectReason,'disconnect_timeout');
 const peer=addPlayer(room,'Peer');
 next.streams.add({});
 at(peer,9,150,Math.PI);
 step(room);
 assert.equal(own(room,peer).defeat,'wall');
 room.round.phase='finished';
 assert.equal(startRound(room,next,18),'ok');
 assert.equal(Object.hasOwn(own(room,peer),'defeat'),false);
 assert.equal(Object.hasOwn(own(room,next),'defeat'),false);
});
test('defeat copy only interprets closed known reasons from a nonliving own record',async()=>{
 const source=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
 const fn=runInNewContext(source.slice(source.indexOf('function defeatLabel('),source.indexOf('let spectateView='))+'\ndefeatLabel');
 assert.match(fn({alive:false,defeat:'wall'}),/стеной/);
 assert.match(fn({alive:false,defeat:'snake'}),/змеёй/);
 for(const value of [undefined,{}, {alive:false}, {alive:true,defeat:'wall'},
  {alive:false,defeat:'disconnect_timeout'}, {alive:false,defeat:'<b>fake</b>'}])assert.equal(fn(value),'');
});
