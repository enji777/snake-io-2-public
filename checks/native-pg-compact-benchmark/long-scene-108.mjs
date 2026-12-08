// QA-only deterministic scene. The caller must pass a private sandbox room.
import assert from 'node:assert/strict';
import {BASE_SPEED,BOOST_MULTIPLIER} from '../../online/public/motion.js';

export const BODY_POINTS=108, RADIUS=106, STEP=1/25;
export const SCENE_SEED=0x5EED108, SCENE_ID='orbit-grid-108-v1';
const centers=[[128,176],[384,176],[640,176],[896,176],[128,528],[384,528],[640,528],[896,528]];
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const boostAt=tick=>tick%100<10;
const chordAngle=boost=>2*Math.asin(BASE_SPEED*(boost?BOOST_MULTIPLIER:1)*STEP/(2*RADIUS));
function rng(seed){
 let x=seed;
 return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296;};
}
export function seedLongScene(room,seats){
 assert.ok([2,8].includes(seats),'scene requires exactly 2 or 8 real seats');
 assert.equal(room.round,undefined,'scene may never change timed or rewarded state');
 assert.ok(room.arena==='night'||room.arena==='ice','test both production arenas independently');
 assert.equal(room.players.size,seats);assert.equal(room.bots.size,0);
 const route=new Map(), slots=seats===2?[0,7]:centers.map((_,i)=>i);
 room.random=rng(SCENE_SEED);
 room.foodSerial=0;room.food=[];
 // Food lies inside radius 38 of the orbit centers, comfortably off the 106 unit path.
 for(let i=0;i<35;i++){
  const [cx,cy]=centers[i%centers.length],theta=room.random()*2*Math.PI;
  const r=6+room.random()*32;room.food.push({id:++room.foodSerial,x:cx+Math.cos(theta)*r,y:cy+Math.sin(theta)*r});
 }
 let index=0;
 for(const p of room.players.values()){
  const [cx,cy]=centers[slots[index]],theta=.17+index*.47;index++;
  const activeBoost=boostAt(room.tick),d=chordAngle(activeBoost);
  const position=t=>({x:cx+Math.cos(t)*RADIUS,y:cy+Math.sin(t)*RADIUS});
  const body=Array.from({length:BODY_POINTS},(_,i)=>position(theta-i*6/RADIUS));
  route.set(p.id,{cx,cy});
  Object.assign(p,{...body[0],alive:true,shield:0,score:32,
   
   heading:theta+Math.PI/2-d/2,turn:wrap(theta+Math.PI/2+d/2),
   spin:room.arena==='ice'?d/STEP:0,body,bodySerial:BODY_POINTS,travel:0,boost:activeBoost});
 }
 assertLongScene(room,route);return route;
}
// Applies only the scripted control before the regular authoritative step.
// No position overwrite, shielding, death suppression, or altered collision.
export function orbitControls(room,route){
 const boost=boostAt(room.tick),d=chordAngle(boost),weight=.13*(-Math.expm1(-STEP/.13));
 for(const p of room.players.values()){
  const lane=route.get(p.id);assert.ok(lane&&p.alive,'fixture seat changed or died');
  const theta=Math.atan2(p.y-lane.cy,p.x-lane.cx),want=theta+Math.PI/2+d/2;
  let turn=want;
  if(room.arena==='ice'){
   // Invert the production steering integrator; reject infeasible targets.
   const aim=(wrap(want-p.heading)-p.spin*weight)/(STEP-weight);
   assert.ok(Math.abs(aim)<5.7,'fixture exceeded ice steering limits');
   turn=p.heading+aim/7;
  }
  p.turn=wrap(turn);p.boost=boost;
 }
}
export function assertLongScene(room,route){
 assert.equal(room.players.size,route.size);
 let total=0;
 for(const p of room.players.values()){
  assert.ok(p.alive&&p.shield===0,'long scene must use live unshielded snakes');
  assert.equal(p.body.length,BODY_POINTS,'all tails must be simultaneously maximal');
  const lane=route.get(p.id);
  assert.ok(lane&&Math.abs(Math.hypot(p.x-lane.cx,p.y-lane.cy)-RADIUS)<1,'orbit drift');
  total+=p.body.length;
 }
 assert.equal(total,route.size*BODY_POINTS);assert.equal(room.food.length,35);
 return total;
}

