import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAudioEvents} from '../public/audio-events.js';

const own={id:'Seat-A',alive:true,score:0,boost:false};
const peer={id:'Seat-B',alive:true,score:0,boost:false};
const sandbox={room:'AB1234',id:own.id,mode:'sandbox'};
const ordinary={...sandbox,mode:'timed'};
const quick={...ordinary,quick:true};
const training={...ordinary,room:'CD5678',training:true};
const round=(phase, options={})=>({number:1,phase,training:false,host:own.id,leftMs:0,ranking:[],cause:null,...options});
const player=(changes={})=>({...own,...changes});
const observed=(tick,round,players=[own,peer])=>({tick,round,players});
const result=(session)=>[['final',session.room+'/'+session.id+'/1']];
const finished=(ids=[own.id,peer.id])=>round('finished',{ranking:ids.map((id,i)=>({id,rank:i+1,score:3-i})),cause:'time'});

test('first sandbox frame is silent; only own authoritative food, boost rise and physical death cue',()=>{
 const observer=createAudioEvents(),see=(tick,me,other=peer)=>observer.observe(observed(tick,undefined,[me,other]),sandbox,tick*40);
 assert.deepEqual(see(1,player({score:7,boost:true})),[]);
 assert.deepEqual(see(2,player({score:7,boost:true}),{...peer,score:12}),[]);
 assert.deepEqual(see(3,player({score:9,boost:true})),[['food']]);
 assert.deepEqual(see(4,player({score:9})),[]);
 assert.deepEqual(see(5,player({score:10,boost:true})),[['food'],['boost']]);
 assert.deepEqual(see(6,player({score:10,alive:false})),[['death']]);
 assert.deepEqual(see(7,player({score:10,alive:false})),[]);
 assert.deepEqual(see(8,own),[]); // Respawn is neither food nor boost.
 assert.deepEqual(see(9,player({score:1,boost:true})),[['food'],['boost']]);
});

test('countdown sounds once on entry or a fresh lower displayed second, never by catching up',()=>{
 const observer=createAudioEvents(),see=(tick,r,at=tick*40)=>observer.observe(observed(tick,r),ordinary,at);
 assert.deepEqual(see(10,round('waiting',{number:0})),[]);
 assert.deepEqual(see(10,round('countdown',{leftMs:3000})),[['countdown']]);
 assert.deepEqual(see(11,round('countdown',{leftMs:2960})),[]);
 assert.deepEqual(see(36,round('countdown',{leftMs:1960})),[['countdown']]);
 assert.deepEqual(see(50,round('countdown',{leftMs:400})),[['countdown']]);
 assert.deepEqual(see(51,round('active',{leftMs:60000})),[]);
 observer.reset();
 assert.deepEqual(see(62,round('countdown',{leftMs:1080})),[]); // Joined mid-countdown.
 assert.deepEqual(see(64,round('countdown',{leftMs:1000})),[['countdown']]);
});

test('settling may finish at equal simulation tick; no replay on duplicate, stale frames or reconnect',()=>{
 const observer=createAudioEvents(),see=(tick,r,at=tick*40)=>observer.observe(observed(tick,r),ordinary,at);
 assert.deepEqual(see(88,round('active')),[]);
 assert.deepEqual(see(89,round('settling')),[]);
 assert.deepEqual(see(89,finished(),3600),result(ordinary));
 assert.deepEqual(see(89,finished(),3640),[]);
 assert.deepEqual(see(90,round('active'),3680),[]); // Late old phase.
 assert.deepEqual(see(90,finished(),3680),[]);
 observer.reset();
 assert.deepEqual(see(90,finished(),3700),[]);
 observer.reset();
 assert.deepEqual(see(89,round('active'),3800),[]);
 assert.deepEqual(see(89,finished(),3840),[]); // Even a replayed transition after reset can't ring twice.
 assert.deepEqual(see(90,round('countdown',{number:2,leftMs:3000}),3880),[['countdown']]);
 assert.deepEqual(see(91,round('active',{number:1}),3920),[]);
});

test('separate quick, training and seats with the same round number do not share final dedupe keys',()=>{
 const observer=createAudioEvents(),play=(session,tick)=>{
  assert.deepEqual(observer.observe(observed(tick,round('active')),session,tick*40),[]);
  assert.deepEqual(observer.observe(observed(tick+1,finished()),session,(tick+1)*40),result(session));
 };
 play(quick,110);
 play(training,10); // New room clocks may start lower.
 play({...quick,id:peer.id},20);
});

test('first finished snapshot, skipped active phase, or a result not ranking the own seat is silent',()=>{
 const observer=createAudioEvents(),see=(tick,r)=>observer.observe(observed(tick,r),ordinary,tick*40);
 assert.deepEqual(see(100,finished()),[]);
 observer.reset();
 assert.deepEqual(see(98,round('active')),[]);
 assert.deepEqual(see(100,finished()),[]);
 observer.reset();
 assert.deepEqual(see(100,round('countdown',{number:2,leftMs:2800})),[]);
 assert.deepEqual(see(175,{...finished(),number:2}),[]);
 observer.reset();
 assert.deepEqual(see(180,round('active',{number:3})),[]);
 assert.deepEqual(see(190,{...finished([peer.id]),number:3}),[]);
});

test('gaps, stale tick/time, missing own row and backwards score do not generate catch-up motion cues',()=>{
 const observer=createAudioEvents();
 const see=(tick,players,at)=>observer.observe(observed(tick,round('active'),players),ordinary,at);
 assert.deepEqual(see(10,[own],0),[]);
 assert.deepEqual(see(9,[player({score:31})],200),[]);
 assert.deepEqual(see(11,[player({score:30})],401),[]); // Real receive-time gap.
 assert.deepEqual(see(12,[player({score:31,boost:true})],400),[]); // Stale receive time.
 assert.deepEqual(see(24,[player({score:32,boost:true})],441),[]); // Server tick gap.
 assert.deepEqual(see(25,[peer],481),[]);
 assert.deepEqual(see(26,[player({score:33,alive:false})],521),[]);
 assert.deepEqual(see(27,[player({score:12})],561),[]);
 assert.deepEqual(see(28,[player({score:1,boost:true})],601),[]); // Respawn/reset missed.
 assert.deepEqual(see(29,[player({score:2,boost:true})],641),[['food']]);
});

test('last collision can be authoritative on the terminal snapshot of a timed round',()=>{
 const observer=createAudioEvents();
 assert.deepEqual(observer.observe(observed(49,round('active')),ordinary,1960),[]);
 const dead=player({alive:false});
 assert.deepEqual(observer.observe(observed(50,finished(),[dead,peer]),ordinary,2000),[['death'],...result(ordinary)]);
});

test('invalid input cannot replace a known valid baseline',()=>{
 const observer=createAudioEvents();
 assert.deepEqual(observer.observe(observed(1,round('active')),ordinary,40),[]);
 assert.deepEqual(observer.observe(observed(2,round('__proto__')),ordinary,80),[]);
 assert.deepEqual(observer.observe(observed(2,undefined),ordinary,80),[]);
 assert.deepEqual(observer.observe(observed(2,round('active')),{},80),[]);
 assert.deepEqual(observer.observe(observed(2,round('active'),[player({score:1})]),ordinary,80),[['food']]);
});
