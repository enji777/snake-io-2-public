import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';

export const longAudit={steps:0,lastBodies:0};
const game=new URL('../../online/game.mjs',import.meta.url).href;
const fixture=new URL('../native-pg-compact-benchmark/long-scene-108.mjs',import.meta.url).href;
// Review against the previous pin: only addPlayer gained an optional
// deferred-spawn branch for queued seats. The fixed eight starts normally;
// the physics entrypoint and frozen geometry fixture are unchanged.
const stamp='3a90c47cd48c704b9e49cc6388b609a347b7f8679773cbe5cff497e5191619aa';
const sceneStamp='e3ce0464b54870cc0c9c11ccedd25a73d33dd2b1506620d9d354fd136d0fe92c';
const hash=x=>createHash('sha256').update(x).digest('hex');
const anchor='export function step(room,dt=1/25,now=Date.now()){';
export function installEightScene(){
 assert.equal(process.argv[2],'eight');
 assert.equal(hash(readFileSync(new URL(fixture))),sceneStamp);
 Object.defineProperty(globalThis,'__snakeFixedEightAudit',{value:longAudit,configurable:false});
 registerHooks({load(url,ctx,next){
  if(url!==game)return next(url,ctx);
  const bytes=readFileSync(new URL(url)),js=bytes.toString('utf8');
  assert.equal(hash(bytes),stamp,'game_shifted');
  assert.equal(js.split(anchor).length,2);
  return {format:'module',shortCircuit:true,source:`
import {seedLongScene,orbitControls,assertLongScene} from '${fixture}';
const routes=new WeakMap(), audit=globalThis.__snakeFixedEightAudit;
`+js.replace(anchor,`
export function step(room,dt=1/25,now=Date.now()){
 if(room.round?.phase!=='active')return realStep(room,dt,now);
 if(room.players.size!==8||room.training||room.quick||room.wideTraining)throw Error('wrong_fixed_room');
 let route=routes.get(room);
 if(!route){
  // Geometry-only facade: the frozen seed fixture cannot see or change
  // match metadata, deadlines, eligibility or the real round object.
  const geometry={arena:room.arena,players:room.players,bots:room.bots,tick:room.tick};
  route=seedLongScene(geometry,8);routes.set(room,route);
  Object.assign(room,{food:geometry.food,foodSerial:geometry.foodSerial,random:geometry.random});
 }
 orbitControls(room,route);realStep(room,dt,now);
 audit.lastBodies=assertLongScene(room,route);audit.steps++;
}
function realStep(room,dt=1/25,now=Date.now()){
`)};
 }});
}
