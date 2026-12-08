import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makePeerTimeline,PEER_BASE_DELAY,PEER_MAX_DELAY} from '../public/peer-timeline.js';
import {interpolationPair} from '../public/motion.js';

function exercise(lags){
 const timeline=makePeerTimeline(),frames=[];
 const arrivals=lags.map((delay,tick)=>({at:tick*40+100+delay,tick}));
 const pending=[];let processed=0,underA=0,underB=0,maxLag=0;
 let priorA=null,priorB=null,maxVelocityA=0,maxVelocityB=0;
 for(let now=100;now<lags.length*40+100;now+=1000/120){
  while(processed<arrivals.length&&arrivals[processed].at<=now)pending.push(arrivals[processed++]);
  while(pending.length){
   const event=pending.shift(),prior=frames.at(-1),expected=prior?prior.at+(event.tick-prior.tick)*40:event.at;
   const at=prior?Math.max(prior.at+1,expected+(event.at-expected)*.09):event.at;
   timeline.observe(event.at,event.tick);
   frames.push({at,tick:event.tick});if(frames.length>8)frames.shift();
  }
  const fixed=now-PEER_BASE_DELAY,adaptive=timeline.sample(now);
  if(now<450||frames.length<2)continue;
  const last=frames.at(-1).at;
  if(fixed>=last)underA++;
  if(adaptive>=last)underB++;
  maxLag=Math.max(maxLag,now-adaptive);
  const position=time=>{
   const p=interpolationPair(frames,time);
   return p.before.tick+(p.after.tick-p.before.tick)*p.mix;
  };
  const x=position(fixed),y=position(adaptive);
  if(priorA!==null){maxVelocityA=Math.max(maxVelocityA,x-priorA);maxVelocityB=Math.max(maxVelocityB,y-priorB);}
  priorA=x;priorB=y;
 }
 return {underA,underB,maxLag,maxVelocityA,maxVelocityB};
}

test('evenly spaced snapshots retain the existing 66ms display buffer',()=>{
 const t=makePeerTimeline();
 for(let i=0;i<30;i++){
  const now=100+i*40;t.observe(now,i);
  assert.equal(t.sample(now),now-66);
 }
});

test('burst replay reduces peer buffer underruns without rewinding or unbounded lag',t=>{
 const delays=Array.from({length:400},(_,i)=>[0,8,16,92,60,24,0,0,0,0,0,0,0][i%13]);
 const stats=exercise(delays);
 t.diagnostic(JSON.stringify(stats));
 assert.ok(stats.underA>0,JSON.stringify(stats));
 assert.ok(stats.underB<=stats.underA*.75,JSON.stringify(stats));
 assert.ok(stats.maxLag<=PEER_MAX_DELAY+.01);
 assert.ok(stats.maxVelocityB<=stats.maxVelocityA*1.15,JSON.stringify(stats));
});
test('reconnect discards the old buffer and rejects a repeated tick sample',()=>{
 const t=makePeerTimeline();
 t.observe(100,1);t.observe(225,2);
 assert.ok(t.target()>PEER_BASE_DELAY);
 t.observe(400,2);
 assert.ok(t.target()<=PEER_MAX_DELAY);
 let last=t.sample(225);
 for(let now=231;now<300;now+=7){const current=t.sample(now);assert.ok(current>=last);last=current;}
 t.reset();t.observe(901,90);
 assert.equal(t.target(),PEER_BASE_DELAY);
 assert.equal(t.sample(901),835);
});
