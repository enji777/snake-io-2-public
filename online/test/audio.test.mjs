import test from 'node:test';
import assert from 'node:assert/strict';
import {createGameAudio,DEFAULT_GAME_AUDIO} from '../public/audio.js';

const mouse={type:'click',isTrusted:true};
const touch={type:'pointerup',isTrusted:true,pointerType:'touch'};
const keyboard={type:'keydown',isTrusted:true,key:'Enter'};

class Parameter {
 value=1; steps=[];
 setValueAtTime(value,time){this.steps.push(['set',value,time]);}
 exponentialRampToValueAtTime(value,time){this.steps.push(['exp',value,time]);}
 linearRampToValueAtTime(value,time){this.steps.push(['line',value,time]);}
}
class AudioNode {
 connection=null; disconnections=0;
 connect(node){this.connection=node;}
 disconnect(){this.connection=null;this.disconnections++;}
}
class Source extends AudioNode {
 frequency=new Parameter(); started=false; stopped=false; onended=null;
 start(at){this.started=true;this.startedAt=at;}
 stop(at){this.stopAt=at;if(at===undefined)this.stopped=true;}
 finish(){assert.equal(this.started,true);this.stopped=true;this.onended?.();}
}
class FakeContext {
 state='suspended'; currentTime=4; destination={};
 oscillators=[]; gains=[]; loops=[]; buffers=[];
 resumeCalls=0; closeCalls=0; resumeFail=false;
 makeGainFailAt=0; oscillatorFail=false; bufferFail=false; bufferAttempts=0;
 createGain(){
   if(this.makeGainFailAt===this.gains.length+1)throw Error('fake cannot create gain');
   const node=new AudioNode();node.gain=new Parameter();this.gains.push(node);return node;
 }
 createOscillator(){
   if(this.oscillatorFail)throw Error('fake cannot create oscillator');
   const node=new Source();this.oscillators.push(node);return node;
 }
 createBuffer(channels,length,rate){
   this.bufferAttempts++;
   if(this.bufferFail)throw Error('fake cannot create buffer');
   const bytes=new Float32Array(length), buffer={channels,rate,bytes,getChannelData:i=>{
     assert.equal(i,0);return bytes;
   }};
   this.buffers.push(buffer);return buffer;
 }
 createBufferSource(){const node=new Source();this.loops.push(node);return node;}
 resume(){
   this.resumeCalls++;
   if(this.resumeFail)return Promise.reject(Error('fake browser refused audio'));
   this.state='running';return Promise.resolve();
 }
 close(){this.closeCalls++;this.state='closed';return Promise.resolve();}
}
function manualTasks(){
 let next=0;
 const work=new Map();
 function step(){
   const entry=work.entries().next().value;
   if(!entry)return false;
   const [id,fn]=entry;
   work.delete(id);
   fn();
   return true;
 }
 return {
   later(fn,ms){assert.equal(ms,0);assert.equal(fn.name,'prepareMusicChunk');const id=next++;work.set(id,fn);return id;},
   cancel(id){work.delete(id);},
   peek:()=>work.values().next().value,
   pending:()=>work.size,
   step,
   flush(){let count=0;while(step())assert.ok(++count<=32,'too many deferred tasks');return count;},
 };
}
function fixture(context=new FakeContext(),options={}){
 let builds=0;
 const tasks=manualTasks();
 const audio=createGameAudio({contextFactory:()=>{builds++;return context;},
   later:tasks.later,cancel:tasks.cancel,...options});
 return {context,audio,tasks,built:()=>builds,active:()=>context.oscillators.filter(s=>s.started&&!s.stopped).length};
}

test('audio is lazy and never queues events before a trusted, current browser gesture',async()=>{
 const {context,audio,built,tasks}=fixture();
 audio.setPlaying(true);
 assert.equal(audio.cue('food'),false);
 assert.equal(audio.cue('final','old-round'),false);
 for(const e of [undefined,{}, {...mouse,isTrusted:false},{...keyboard,repeat:true},
   {...keyboard,isComposing:true},{isTrusted:true,type:'mousemove'}]){
   assert.equal(await audio.unlock(e),false);
 }
 assert.equal(built(),0);
 assert.equal(context.buffers.length,0);
 const unlocked=audio.unlock(touch);
 assert.equal(context.resumeCalls,1,'resume is requested within the gesture stack');
 assert.equal(await unlocked,true);
 assert.equal(context.loops.length,0);
 assert.equal(context.buffers.length,0,'unlock stack does not allocate or fill music');
 assert.equal(tasks.pending(),1);
 assert.equal(tasks.flush(),16);
 assert.equal(context.loops.length,1);
 assert.equal(context.oscillators.length,0);
 assert.equal(audio.cue('final','old-round'),false);
 assert.equal(audio.cue('not-a-cue'),false);
 assert.equal(audio.cue('constructor'),false);
 assert.equal(audio.cue('final',''),false);
 assert.equal(audio.cue('final',{}),false);
 assert.equal(audio.cue('final','round:1\n'),false);
 assert.equal(audio.cue('final','x'.repeat(129)),false);
 assert.equal(audio.cue('food'),true);
 assert.equal(context.oscillators.length,1);
 audio.dispose();
});

test('each supported cue emits a bounded envelope with only one oscillator',async()=>{
 const {context,audio,active}=fixture();
 assert.equal(await audio.unlock(keyboard),true);
 assert.equal(context.gains[0].gain.value,DEFAULT_GAME_AUDIO.effects);
 assert.equal(context.gains[1].gain.value,DEFAULT_GAME_AUDIO.music);
 for(const cue of ['food','boost','death','countdown','final','purchase']){
   const next=context.oscillators.length;
   assert.equal(audio.cue(cue,'arena:round-42'),true);
   assert.equal(context.oscillators.length,next+1);
   const sound=context.oscillators[next], gain=sound.connection;
   assert.equal(sound.startedAt,context.currentTime);
   assert.ok(sound.stopAt>sound.startedAt && sound.stopAt-sound.startedAt<.5);
   assert.equal(gain.connection,context.gains[0]);
   assert.equal(gain.gain.steps[0][1],0);
   assert.equal(gain.gain.steps.at(-1)[1],0);
   assert.ok(gain.gain.steps.every(([,value])=>value>=0&&value<=.10));
   sound.finish();
   assert.equal(active(),0);
   assert.equal(sound.connection,null);
   assert.equal(gain.connection,null);
 }
 assert.equal(audio.cue('final','arena:round-42'),false);
 assert.equal(context.loops.length,0);
 audio.dispose();
});

test('only eight effects can remain active, and a final can preempt one',async()=>{
 const {context,audio,active}=fixture();
 await audio.unlock(mouse);
 for(let i=0;i<8;i++)assert.equal(audio.cue('food'),true);
 for(let i=0;i<32;i++)assert.equal(audio.cue('boost'),false);
 assert.equal(active(),8);
 assert.equal(context.oscillators.length,8);
 assert.equal(audio.cue('final','room-ABC/1'),true);
 assert.equal(context.oscillators[0].stopped,true);
 assert.equal(context.oscillators[0].connection,null);
 assert.equal(active(),8);
 assert.equal(audio.cue('final','room-ABC/1'),false);
 context.oscillators[1].finish();
 assert.equal(active(),7);
 assert.equal(audio.cue('boost'),true);
 assert.equal(active(),8);
 audio.dispose();
 assert.equal(active(),0);
});

test('mute, levels, foreground and game activity manage a single generated music loop',async()=>{
 const {context,audio,active,tasks}=fixture();
 audio.setSettings({effects:4,music:.38});
 audio.setVisible(false);
 audio.setPlaying(true);
 assert.equal(await audio.unlock(mouse),true);
 assert.equal(context.gains[0].gain.value,1);
 assert.equal(context.gains[1].gain.value,.38);
 assert.equal(context.loops.length,0);
 assert.equal(audio.cue('final','hidden:7'),false);
 audio.setVisible(true);
 assert.equal(audio.cue('final','hidden:7'),false);
 assert.equal(context.loops.length,0);
 assert.equal(tasks.flush(),16);
 assert.equal(context.loops.length,1);
 assert.equal(context.loops[0].loop,true);
 assert.ok(context.buffers[0].bytes.some(x=>x!==0));
 assert.equal(context.buffers[0].bytes[0],0);
 assert.ok(context.buffers[0].bytes.at(-1)===0);
 audio.setVisible(true);
 audio.setPlaying(true);
 audio.setSettings({effects:Number.NaN,music:undefined,muted:null});
 assert.equal(context.gains[0].gain.value,1);
 assert.equal(context.gains[1].gain.value,.38);
 assert.equal(context.loops.length,1);
 assert.equal(audio.cue('boost'),true);
 audio.setVisible(false);
 assert.equal(active(),0);
 assert.equal(context.loops[0].stopped,true);
 assert.equal(context.loops[0].connection,null);
 audio.setSettings({muted:true});
 audio.setVisible(true);
 assert.equal(context.loops.length,1);
 assert.equal(audio.cue('purchase'),false);
 audio.setSettings({muted:false,effects:-5});
 assert.equal(context.gains[0].gain.value,0);
 assert.equal(audio.cue('purchase'),false);
 assert.equal(context.loops.length,2);
 assert.equal(context.loops[1].buffer,context.loops[0].buffer);
 audio.setSettings({effects:.5,music:0});
 assert.equal(context.loops[1].stopped,true);
 assert.equal(audio.cue('purchase'),true);
 audio.setSettings({muted:true});
 assert.equal(active(),0);
 audio.setSettings({muted:false,music:4});
 assert.equal(context.gains[1].gain.value,1);
 assert.equal(context.loops.length,3);
 audio.setPlaying(false);
 assert.equal(context.loops[2].stopped,true);
 audio.dispose();
});

test('final deduplication remembers suppressed results and has bounded oldest-ID eviction',async()=>{
 const {context,audio}=fixture();
 audio.setSettings({muted:true});
 await audio.unlock(mouse);
 assert.equal(audio.cue('final','round:1'),false);
 for(let i=2;i<=256;i++)assert.equal(audio.cue('final','round:'+i),false);
 audio.setSettings({muted:false});
 assert.equal(audio.cue('final','round:1'),false);
 assert.equal(audio.cue('final','round:257'),true);
 assert.equal(audio.cue('final','round:2'),false);
 assert.equal(audio.cue('final','round:1'),true); // the bounded, evicted oldest entry
 assert.equal(context.oscillators.length,2);
 audio.dispose();
});

test('failed or unsupported audio is harmless, and a refused resume needs another gesture',async()=>{
 const unsupported=createGameAudio({contextFactory:()=>null});
 assert.equal(await unsupported.unlock(mouse),false);
 assert.equal(unsupported.cue('countdown'),false);
 unsupported.dispose();

 const broken=fixture();
 broken.context.makeGainFailAt=2;
 assert.equal(await broken.audio.unlock(mouse),false);
 assert.equal(broken.context.gains[0].connection,null);
 assert.equal(broken.context.closeCalls,1);
 broken.audio.dispose();
 assert.equal(broken.context.closeCalls,1);

 const retry=fixture();
 retry.context.resumeFail=true;
 assert.equal(await retry.audio.unlock(mouse),false);
 assert.equal(retry.audio.cue('death'),false);
 retry.context.resumeFail=false;
 assert.equal(await retry.audio.unlock({...mouse,isTrusted:false}),false);
 assert.equal(retry.context.resumeCalls,1);
 assert.equal(await retry.audio.unlock(mouse),true);
 assert.equal(retry.context.resumeCalls,2);
 retry.context.oscillatorFail=true;
 assert.equal(retry.audio.cue('death'),false);
 retry.context.oscillatorFail=false;
 assert.equal(retry.audio.cue('death'),true);
 retry.context.bufferFail=true;
 retry.audio.setPlaying(true); // effects independent of unavailable music
 retry.audio.setPlaying(false);
 retry.audio.setPlaying(true);
 assert.equal(retry.tasks.flush(),1);
 retry.audio.setPlaying(true);
 assert.equal(retry.tasks.pending(),0);
 assert.equal(retry.context.bufferAttempts,1);
 assert.equal(retry.audio.cue('food'),true);
 retry.audio.dispose();
});

test('dispose stops, disconnects and closes once even if a browser resume is pending',async()=>{
 const {context,audio,built}=fixture();
 const deferred=Promise.withResolvers();
 context.resume=()=>{context.resumeCalls++;return deferred.promise;};
 audio.setPlaying(true);
 const first=audio.unlock(mouse), second=audio.unlock(touch);
 assert.equal(first,second);
 assert.equal(context.resumeCalls,1);
 audio.dispose();
 audio.dispose();
 context.state='running';
 deferred.resolve();
 assert.equal(await first,false);
 assert.equal(built(),1);
 assert.equal(context.loops.length,0);
 assert.equal(context.closeCalls,1);
 assert.ok(context.gains.every(g=>g.connection===null));
 assert.equal(await audio.unlock(mouse),false);
 assert.equal(audio.cue('genius'),false);
 assert.equal(audio.cue('food'),false);
 audio.setVisible(true);
 audio.setSettings({music:1});
 audio.setPlaying(true);
 assert.equal(context.loops.length,0);
});


test('trusted unlock prewarms the same bounded waveform while waiting, without starting a loop',async()=>{
 const {context,audio,tasks,built}=fixture();
 for(let i=0;i<4;i++)audio.setPlaying(false);
 assert.equal(built(),0);
 assert.equal(tasks.pending(),0);
 assert.equal(await audio.unlock(touch),true);
 assert.equal(await audio.unlock(mouse),true);
 audio.setSettings({music:.34});
 assert.equal(tasks.pending(),1);
 assert.equal(context.buffers.length,0);
 let bytes=null;
 for(let i=1;i<=16;i++){
   assert.equal(tasks.step(),true);
   assert.equal(context.buffers.length,1);
   bytes??=context.buffers[0].bytes;
   const limit=i*6400;
   assert.ok(bytes.subarray(limit-6400,limit).some(x=>x!==0));
   assert.ok(bytes.subarray(limit).every(x=>x===0),'later chunks remain untouched');
   assert.equal(tasks.pending(),i===16?0:1);
   assert.equal(context.loops.length,0,'prewarming does not play in lobby/countdown');
 }
 const rate=16000, frames=12800, notes=[146.83,174.61,220,174.61,130.81,164.81,196,164.81];
 for(const j of [0,1,1920,6399,6400,9920,12799]){
   for(let i=0;i<notes.length;i++){
     const phase=(2*Math.PI*notes[i]/rate)*j;
     const envelope=Math.min(1,j/(rate*.12),(frames-1-j)/(rate*.18));
     const expected=Math.fround(envelope*(.046*Math.sin(phase)+.014*Math.sin(phase*2)+.007*Math.sin(phase*3)));
     assert.ok(bytes[i*frames+j]===expected,'unchanged samples around chunk and note boundaries');
   }
 }
 audio.setPlaying(true);
 assert.equal(context.loops.length,1);
 assert.equal(context.loops[0].buffer,context.buffers[0]);
 assert.equal(tasks.pending(),0);
 audio.dispose();
});

test('hidden, muted, zero music or non-running audio cancels partial preparation and ignores stale tasks',async()=>{
 const cases=[
   {disable:({audio})=>audio.setVisible(false),enable:({audio})=>audio.setVisible(true)},
   {disable:({audio})=>audio.setSettings({muted:true}),enable:({audio})=>audio.setSettings({muted:false})},
   {disable:({audio})=>audio.setSettings({music:0}),enable:({audio})=>audio.setSettings({music:.24})},
   {disable:({audio,context})=>{context.state='suspended';audio.setPlaying(false);},
    enable:async({audio})=>assert.equal(await audio.unlock(mouse),true)},
 ];
 for(const {disable,enable} of cases){
   const f=fixture(),{context,audio,tasks}=f;
   await audio.unlock(mouse);
   assert.equal(tasks.step(),true);
   const oldBytes=context.buffers[0].bytes;
   const stale=tasks.peek();
   disable(f);
   assert.equal(tasks.pending(),0);
   assert.equal(context.loops.length,0);
   await enable(f);
   assert.equal(tasks.pending(),1);
   stale(); // an already-dequeued callback may still be delivered
   assert.equal(tasks.pending(),1);
   assert.ok(oldBytes.subarray(6400).every(x=>x===0),'stale work cannot fill its old buffer');
   assert.equal(tasks.flush(),16);
   assert.equal(context.buffers.length,2);
   assert.equal(context.loops.length,0);
   audio.setPlaying(true);
   assert.equal(context.loops.length,1);
   assert.equal(context.loops[0].buffer,context.buffers[1]);
   audio.dispose();
 }
});

test('muted or zero-music unlock does no music work, and dispose fences already queued work',async()=>{
 for(const settings of [{muted:true},{music:0}]){
   const {context,audio,tasks}=fixture();
   audio.setSettings(settings);
   audio.setPlaying(true);
   await audio.unlock(mouse);
   assert.equal(tasks.pending(),0);
   assert.equal(context.buffers.length,0);
   audio.setSettings({music:.24,muted:false});
   assert.equal(tasks.step(),true);
   const stale=tasks.peek();
   audio.dispose();
   assert.equal(tasks.pending(),0);
   stale();
   assert.equal(tasks.flush(),0);
   assert.equal(context.buffers.length,1);
   assert.ok(context.buffers[0].bytes.subarray(6400).every(x=>x===0));
   assert.equal(context.loops.length,0);
   assert.equal(context.closeCalls,1);
 }
});

test('a missing music API or failing scheduler does not retry per frame or disable effects',async()=>{
 let failedCalls=0;
 const {context,audio}=fixture(undefined,{later(){failedCalls++;throw Error('fake scheduler refused');}});
 assert.equal(await audio.unlock(mouse),true);
 for(let i=0;i<15;i++)audio.setPlaying(true);
 assert.equal(failedCalls,1);
 assert.equal(context.buffers.length,0);
 assert.equal(context.loops.length,0);
 assert.equal(audio.cue('boost'),true);
 audio.dispose();
 const missing=fixture();
 missing.context.createBuffer=undefined;
 assert.equal(await missing.audio.unlock(mouse),true);
 assert.equal(missing.tasks.flush(),1);
 missing.audio.setPlaying(true);
 assert.equal(missing.tasks.pending(),0);
 assert.equal(missing.audio.cue('countdown'),true);
 missing.audio.dispose();
});

test('a later gesture retries a stalled resume without replay or unbounded native calls',async()=>{
 let now=0;
 const {context,audio,built,tasks}=fixture(new FakeContext(),{clock:()=>now});
 const old=Promise.withResolvers(),fresh=Promise.withResolvers();
 context.resume=()=>[old,fresh][context.resumeCalls++].promise;
 const first=audio.unlock(mouse);
 now=1499;assert.equal(audio.unlock(touch),first);
 now=1500;const second=audio.unlock(touch);
 assert.notEqual(first,second);
 now=5000;assert.equal(audio.unlock(mouse),second);
 assert.equal(context.resumeCalls,2);
 assert.equal(built(),1);
 context.state='running';
 old.resolve();assert.equal(await first,false);
 assert.equal(tasks.pending(),0,'superseded attempt did not start preparing sound');
 fresh.resolve();assert.equal(await second,true);
 assert.equal(tasks.pending(),1);
 assert.equal(context.oscillators.length,0);
 assert.equal(audio.cue('food'),true);
 assert.equal(context.oscillators.length,1);
 audio.dispose();
});
