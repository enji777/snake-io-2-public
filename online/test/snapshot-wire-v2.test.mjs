import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom,addPlayer,resetFood,snapshot} from '../game.mjs';
import {createRound,roundView} from '../round.mjs';
import {COMPACT_SNAPSHOT_V2,encodeSnapshot,decodeSnapshot,SNAPSHOT_V2_LIMITS}
 from '../public/snapshot-wire-v2.js';

const wire=frame=>JSON.parse(JSON.stringify(frame));
const packed=frame=>wire(encodeSnapshot(frame,COMPACT_SNAPSHOT_V2));
function full(arena='ice'){
 const room=makeRoom('ABCDEF',arena);
 room.random=()=>0.375;
 resetFood(room);
 const actor=addPlayer(room,'Пилот 🟢');
 Object.assign(actor,{skin:'mint',score:83,seq:9007199254740991,bodySerial:12699,
  heading:Math.PI-1e-14,turn:-1.23456789012345,spin:-0.09376543219876,boost:true,
  x:321.29,y:222.26,body:[{x:0.039,y:-0.029},{x:-3276.8,y:3276.7},{x:258.39,y:221.04}]});
 room.tick=91;
 room.round=createRound();
 room.round.number=3;room.round.phase='finished';room.round.cause='time';
 room.round.ranking=[{id:actor.id,nick:actor.nick,rank:1,score:actor.score}];
 return {...snapshot(room),round:roundView(room),additionalField:{version:'preserve'}};
}

test('absent/unknown opt-in is the unchanged legacy frame; unknown tagged data is not guessed',()=>{
 const source=full();
 assert.equal(encodeSnapshot(source),source);
 assert.equal(encodeSnapshot(source,'pairs16-v1'),source);
 assert.equal(encodeSnapshot(source,'future'),source);
 assert.equal(decodeSnapshot(source),source);
 const result=encodeSnapshot(source,COMPACT_SNAPSHOT_V2);
 assert.equal(result.wire,COMPACT_SNAPSHOT_V2);
 assert.equal(typeof result.food,'string');
 assert.equal(typeof result.players[0].body,'string');
 assert.throws(()=>decodeSnapshot({...result,wire:'future'}),/unknown_snapshot_wire/);
 assert.throws(()=>decodeSnapshot({...source,wire:null}),/unknown_snapshot_wire/);
 assert.throws(()=>encodeSnapshot(result,COMPACT_SNAPSHOT_V2),/invalid_snapshot_source/);
});

test('night and ice match legacy JSON exactly, including head, heading, optional spin, score and ACK',()=>{
 for(const arena of ['night','ice']){
  const original=full(arena);
  const old=wire(original);
  const decoded=decodeSnapshot(packed(original));
  assert.deepEqual(decoded,old);
  assert.deepEqual(wire(original),old,'codec does not mutate its source');
  assert.equal(decoded.players[0].ack,9007199254740991);
  assert.equal(decoded.players[0].heading,Math.PI-1e-14);
  assert.equal(Object.hasOwn(decoded.players[0],'spin'),arena==='ice');
  assert.deepEqual(decoded.round.ranking,old.round.ranking);
  assert.deepEqual(decoded.players[0].body[0],[0,0],'legacy JSON normalizes -0');
  assert.deepEqual(decoded.players[0].body[1],[-3276.8,3276.7]);
 }
});

test('full v2 frames need no previous frame or reconnect state',()=>{
 const previous=full();
 const next={...previous,tick:116,
  players:previous.players.map(p=>({...p,ack:41,bodySerial:p.bodySerial+3})),
  round:{...previous.round,phase:'settling',ranking:[],cause:null}};
 const packets=[packed(previous),packed(next)];
 assert.deepEqual(decodeSnapshot(packets[1]),wire(next));
 assert.deepEqual(decodeSnapshot(packets[0]),wire(previous));
 assert.deepEqual(decodeSnapshot(packets[1]),wire(next));
 assert.deepEqual(decodeSnapshot(packed({...next,food:[],players:[]})),wire({...next,food:[],players:[]}));
});

test('oversize or non-exact source coordinates fall back without losing any data',()=>{
 const source=full(),p=source.players[0],lim=SNAPSHOT_V2_LIMITS;
 for(const fallback of [
  {...source,food:[[1.25,0]]},{...source,food:[[3276.8,0]]},{...source,food:[[-3276.9,0]]},
  {...source,food:[[1,2,3]]},{...source,food:[null]},
  {...source,food:Array.from({length:lim.food+1},()=>[1,2])},
  {...source,players:[{...p,body:Array.from({length:lim.body+1},()=>[1,2])}]},
  {...source,players:Array.from({length:lim.players+1},()=>p)}
 ]){
  assert.equal(encodeSnapshot(fallback,COMPACT_SNAPSHOT_V2),fallback);
  assert.equal(JSON.stringify(encodeSnapshot(fallback,COMPACT_SNAPSHOT_V2)),JSON.stringify(fallback));
 }
});

test('v2 checks player and binary bounds before expansion and refuses malformed tokens',()=>{
 const frame=packed(full()),lim=SNAPSHOT_V2_LIMITS;
 for(const invalid of ['A','AA A=','@@==','AAAA\n','AAAA====','AAAAAB=='])
  assert.throws(()=>decodeSnapshot({...frame,food:invalid}),/snapshot_v2_base64/);
 assert.throws(()=>decodeSnapshot({...frame,food:'AA=='}),/snapshot_v2_points_length/);
 assert.throws(()=>decodeSnapshot({...frame,food:'A'.repeat(4*Math.ceil(lim.food*4/3)+4)}),/snapshot_v2_points_limit/);
 assert.throws(()=>decodeSnapshot({...frame,players:[{...frame.players[0],body:[0,0]}]}),/snapshot_v2_points_limit/);
 assert.throws(()=>decodeSnapshot({...frame,players:[null]}),/snapshot_v2_player_shape/);
 assert.throws(()=>decodeSnapshot({...frame,players:Array(lim.players+1).fill(frame.players[0])}),/snapshot_v2_players_limit/);
 const source=full(),p=source.players[0];
 const bound={...source,food:Array(lim.food).fill([0,1.1]),players:[{...p,body:Array(lim.body).fill([0,1.1])}]};
 assert.deepEqual(decodeSnapshot(packed(bound)),wire(bound));
});
