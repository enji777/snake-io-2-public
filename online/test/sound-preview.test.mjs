import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');

function fixture(){
 const status={textContent:''},timers=new Map(),plays=[],events={};
 const details={open:true,addEventListener:(name,fn)=>{events[name]=fn;}};
 const button={closest:()=>details,addEventListener(){}};
 let unlocks=0,next=Promise.resolve(true),counter=0;
 const root={audio:{unlock(){unlocks++;return next;},cue(kind){plays.push(kind);return true;}},
  $:id=>id==='pref-sound-test-status'?status:id==='pref-sound-test'?button:null,audioControls:true,session:null,joiningRoom:false,
  document:{hidden:false},muteInput:{checked:false},effectsInput:{value:'55'},optionalAudio:fn=>fn(),
  setTimeout(fn){timers.set(++counter,fn);return counter;},clearTimeout:id=>timers.delete(id)};
 const worker=runInNewContext(
  client.slice(client.indexOf("const soundTest=$('pref-sound-test')"),client.indexOf('function optionalAudio('))+
  '\n({previewGameSound,cancelSoundTest})',root);
 return {root,status,timers,plays,details,events,unlocks:()=>unlocks,delay:p=>{next=p;},...worker};
}
const click={isTrusted:true,type:'click'};

test('a sound preview produces one pickup cue only when deliberately requested and unmuted',async()=>{
 const x=fixture();
 await x.previewGameSound({isTrusted:false,type:'click'});
 assert.equal(x.unlocks(),0);
 x.root.muteInput.checked=true;await x.previewGameSound(click);
 assert.match(x.status.textContent,/Звук выключен/);
 x.root.muteInput.checked=false;x.root.effectsInput.value='0';await x.previewGameSound(click);
 assert.match(x.status.textContent,/на нуле/);
 assert.equal(x.unlocks(),0);
 x.root.effectsInput.value='55';await x.previewGameSound(click);
 assert.deepEqual(x.plays,['food']);
 assert.match(x.status.textContent,/Тестовый сигнал запущен/);
});

test('preview timeout and preference changes fence late browser unlock',async()=>{
 const x=fixture();
 let release;
 x.delay(new Promise(resolve=>{release=resolve;}));
 const old=x.previewGameSound(click);
 [...x.timers.values()][0]();
 await old;release(true);
 assert.deepEqual(x.plays,[]);
 assert.match(x.status.textContent,/не запустился/);
 x.delay(new Promise(resolve=>{release=resolve;}));
 const edited=x.previewGameSound(click);
 x.cancelSoundTest();release(true);await edited;
 assert.deepEqual(x.plays,[]);
 assert.equal(x.status.textContent,'');
 x.delay(Promise.resolve(true));await x.previewGameSound(click);
 assert.deepEqual(x.plays,['food']);
 assert.equal(x.timers.size,0);
});

test('closing settings cancels a delayed sound test before the next panel paint',async()=>{
 const x=fixture();let release;
 x.delay(new Promise(resolve=>{release=resolve;}));
 const queued=x.previewGameSound(click);
 assert.match(x.status.textContent,/Проверяю/);
 x.details.open=false;
 release(true);await queued; // The native toggle event may still be queued.
 assert.deepEqual(x.plays,[]);
 x.events.toggle?.();
 assert.equal(x.status.textContent,'');
 await x.previewGameSound(click);
 assert.equal(x.unlocks(),1);
 x.details.open=true;
 await x.previewGameSound(click);
 assert.deepEqual(x.plays,['food']);
});
