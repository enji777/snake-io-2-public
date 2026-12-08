import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {makeRoom,addPlayer,snapshot} from '../game.mjs';
import {createRound,roundView} from '../round.mjs';
import {COMPACT_SNAPSHOT_V3,encodeSnapshot,decodeSnapshot,SNAPSHOT_V3_LIMITS}
 from '../public/snapshot-wire-v3.js';

const json=value=>JSON.parse(JSON.stringify(value));
const pack=value=>json(encodeSnapshot(value,COMPACT_SNAPSHOT_V3));
const bytes=(...values)=>btoa(String.fromCharCode(...values));
const firstByte=payload=>atob(payload).charCodeAt(0);
const frame=(food=[],players=[])=>({wire:COMPACT_SNAPSHOT_V3,food,players});

function complete(arena){
 const room=makeRoom('ABCDEF',arena);
 const player=addPlayer(room,'Локальный 🟢');
 Object.assign(player,{skin:'mint',score:83,seq:9007199254740991,bodySerial:12699,
  heading:Math.PI-1e-14,turn:-1.23456789012345,spin:-0.09376543219876,boost:true,
  x:321.29,y:222.26,body:[{x:0.039,y:-0.029},{x:-3276.8,y:3276.7},{x:258.39,y:221.04}]});
 room.tick=91;
 room.round=createRound();
 room.round.number=3;room.round.phase='finished';room.round.cause='time';
 room.round.ranking=[{id:player.id,nick:player.nick,rank:1,score:player.score}];
 return {...snapshot(room),round:roundView(room),additionalField:{version:'preserve'}};
}

test('standalone V3 full snapshots preserve JSON positions, ACK, metadata, rankings and reconnect',()=>{
 for(const arena of ['night','ice']){
  const source=complete(arena),expected=json(source);
  const old=pack(source);
  const later={...source,tick:116,players:source.players.map(p=>({...p,ack:41,bodySerial:p.bodySerial+3})),
   round:{...source.round,phase:'settling',ranking:[],cause:null}};
  const next=pack(later);
  assert.equal(encodeSnapshot(source),source);
  assert.equal(encodeSnapshot(source,'pairs16-v2'),source);
  assert.equal(decodeSnapshot(source),source);
  assert.equal(old.wire,COMPACT_SNAPSHOT_V3);
  assert.equal(next.wire,COMPACT_SNAPSHOT_V3);
  assert.deepEqual(decodeSnapshot(next),json(later));
  assert.deepEqual(decodeSnapshot(old),expected);
  assert.deepEqual(decodeSnapshot(next),json(later));
  assert.deepEqual(json(source),expected);
  assert.equal(decodeSnapshot(old).players[0].ack,9007199254740991);
  assert.equal(decodeSnapshot(old).players[0].heading,Math.PI-1e-14);
  assert.equal(Object.hasOwn(decodeSnapshot(old).players[0],'spin'),arena==='ice');
  assert.deepEqual(decodeSnapshot(old).players[0].body[0],[0,0]);
  assert.throws(()=>decodeSnapshot({...next,wire:'pairs16-v2'}),/unknown_snapshot_wire/);
  assert.throws(()=>encodeSnapshot(old,COMPACT_SNAPSHOT_V3),/invalid_snapshot_source/);
 }
});

test('nearby, escape and all-absolute arrays preserve order and use the smallest field layout',()=>{
 const mixed=[[0,0],[.1,-.1],[12.8,-12.9],[1000,200],[1000.1,200.5],[1000.2,200.4]];
 const opposite=[[-3276.8,-3276.8],[3276.7,3276.7],[-3276.8,-3276.8],[3276.7,3276.7]];
 const smaller=Array.from({length:108},(_,i)=>[-10+i*.1,5-i*.1].map(n=>Number(n.toFixed(1))));
 const source={players:[{id:'one',body:mixed},{id:'two',body:smaller},{id:'three',body:[]}],food:opposite};
 const packed=pack(source);
 assert.deepEqual(decodeSnapshot(packed),source);
 assert.equal(firstByte(packed.food),opposite.length);
 assert.equal(atob(packed.food).length,1+4*opposite.length);
 assert.equal(firstByte(packed.players[0].body),128+mixed.length);
 assert.equal(atob(packed.players[0].body).length,1+4+2+5+5+2+2);
 assert.equal(firstByte(packed.players[1].body),128+smaller.length);
 assert.equal(atob(packed.players[1].body).length,1+4+2*(smaller.length-1));
 assert.equal(packed.players[2].body,'');
 assert.deepEqual(decodeSnapshot(pack({food:[],players:[]})),{food:[],players:[]});
});

test('unrepresentable input and gameplay count changes use an entire unchanged legacy frame',()=>{
 const source=complete('night'),actor=source.players[0],lim=SNAPSHOT_V3_LIMITS;
 for(const invalid of [{...source,food:[[1.25,0]]},{...source,food:[[3276.8,0]]},
  {...source,food:[[-3276.9,0]]},{...source,food:[[NaN,0]]},{...source,food:[[1,2,3]]},{...source,food:[null]},
  {...source,food:new Array(1)},
  {...source,food:Array(lim.food+1).fill([0,0])},
  {...source,players:[{...actor,body:Array(lim.body+1).fill([0,0])}]},
  {...source,players:Array(lim.players+1).fill(actor)}]){
  assert.equal(encodeSnapshot(invalid,COMPACT_SNAPSHOT_V3),invalid);
 }
 const maximal={food:Array(lim.food).fill([1,2]),players:Array(lim.players).fill({body:Array(lim.body).fill([1,2])})};
 assert.deepEqual(decodeSnapshot(pack(maximal)),maximal);
});

test('decoding checks canonical base64, count, actual lengths, integer overflow and escape shape',()=>{
 const lim=SNAPSHOT_V3_LIMITS;
 for(const invalid of ['A','AA A=','@@==','AAAA\n','AAAA====','AB=='])
  assert.throws(()=>decodeSnapshot(frame(invalid)),/snapshot_v3_base64/);
 for(const invalid of [bytes(0),bytes(lim.food+1), 'A'.repeat(4*Math.ceil((lim.food*4+1)/3)+4)])
  assert.throws(()=>decodeSnapshot(frame(invalid)),/snapshot_v3_points_limit/);
 for(const invalid of [bytes(1,0,0,0),bytes(130,0,0,0,0,1,1,0),
  bytes(132,0,0,0,0,1,0,1,0,128,0)])
  assert.throws(()=>decodeSnapshot(frame(invalid)),/snapshot_v3_points_length/);
 for(const invalid of [bytes(130,255,127,0,0,1,0),bytes(130,0,0,0,128,0,255),bytes(130,0,0,0,0,0,128)])
  assert.throws(()=>decodeSnapshot(frame(invalid)),/snapshot_v3_delta_range/);
 for(const invalid of [bytes(2,0,0,0,0,1,0,0,0),bytes(132,0,0,0,0,128,1,0,0,0,1,0,1,0)])
  assert.throws(()=>decodeSnapshot(frame(invalid)),/snapshot_v3_noncanonical/);
 assert.throws(()=>decodeSnapshot(frame('',[null])),/snapshot_v3_player_shape/);
 assert.throws(()=>decodeSnapshot(frame('',Array(lim.players+1).fill({body:''}))),/snapshot_v3_players_limit/);
 assert.throws(()=>decodeSnapshot(frame('',[{body:[]}])),/snapshot_v3_points_limit/);
});

test('a deterministic mix of arbitrary coordinates and walk segments loses no ordered point',()=>{
 let bits=0x5EED345;
 const next=()=>{bits^=bits<<13;bits^=bits>>>17;bits^=bits<<5;return bits>>>0;};
 const pick=()=>((next()&65535)-32768);
 for(let testCase=0;testCase<60;testCase++){
  const body=[];
  let x=0,y=0;
  for(let i=0;i<testCase+48;i++){
   if(i%((testCase%13)+2)===0){x=pick();y=pick();}
   else{x=Math.max(-32768,Math.min(32767,x+(next()%201)-100));
    y=Math.max(-32768,Math.min(32767,y+(next()%201)-100));}
   body.push([x/10,y/10]);
  }
  const input={food:body.slice().reverse(),players:[{id:'walk',body}],tick:testCase};
  assert.deepEqual(decodeSnapshot(pack(input)),input);
 }
});


test('native byte-to-base64 and Buffer-free browser pathways preserve the same canonical bytes',()=>{
 const script=readFileSync(new URL('../public/snapshot-wire-v3.js',import.meta.url),'utf8').replace(/^export /gm,'');
 const browser=runInNewContext(script+'\n({encodeSnapshot,decodeSnapshot});',{btoa,atob});
 for(const arena of ['night','ice']){
  const source=complete(arena);
  source.food=[[0,0],[.1,-.1],[12.8,-12.9],[1000,200],[1000.1,200.5],[1000.2,200.4]];
  const native=encodeSnapshot(source,COMPACT_SNAPSHOT_V3);
  assert.equal(JSON.stringify(browser.encodeSnapshot(source,COMPACT_SNAPSHOT_V3)),JSON.stringify(native));
  assert.equal(JSON.stringify(browser.decodeSnapshot(native)),JSON.stringify(decodeSnapshot(native)));
 }
});
