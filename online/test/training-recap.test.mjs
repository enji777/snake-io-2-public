import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {makeTrainingLesson} from '../public/training-lesson.js';

const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const source=client.slice(client.indexOf('const lessonEntry='),client.indexOf('function friendCodeState('));
const fixture=()=>{
 const elements=new Map();
 const $=name=>{
  if(!elements.has(name)){
   const attrs=new Map();
   elements.set(name,{hidden:true,dataset:{},textContent:'',
    hasAttribute:key=>attrs.has(key),setAttribute:(key,value)=>attrs.set(key,value),removeAttribute:key=>attrs.delete(key)});
  }
  return elements.get(name);
 };
 const stage={session:{id:'local-seat',training:true},online:true,inputActive:true,snapshot:null,
  document:{hidden:false,activeElement:null},$,focusArena(){},gameInputPageActive:()=>stage.inputActive};
 const api=runInNewContext(source+
  '\n({arm(value){lesson=value;lesson.start();},paintTrainingLesson,resetTrainingLesson})',stage);
 const frame=(number,phase,own={})=>{
  const player={id:stage.session.id,alive:true,ack:0,turn:0,heading:0,score:0,boost:false,...own};
  stage.snapshot={round:{number,phase},players:[player]};
  api.paintTrainingLesson(stage.snapshot,player);
 };
 return {api,stage,frame,$};
};

test('lesson recap records observed actions, acknowledges the tip and resets on the next authoritative round',()=>{
 const {api,stage,frame,$}=fixture(),lesson=makeTrainingLesson();
 api.arm(lesson);
 const recap=$('training-lesson-recap'),text=$('training-lesson-text');
 frame(1,'active');
 assert.match(text.textContent,/1\/4/);
 lesson.markTurn({seq:1,angle:1});
 frame(1,'active',{ack:1,turn:1,heading:.2});
 frame(1,'active',{ack:1,turn:1,heading:.3,score:1});
 lesson.markBoost({seq:2,boost:true});
 frame(1,'active',{ack:2,turn:1,heading:.4,score:1,boost:true});
 assert.match(text.textContent,/3\/4/);
 lesson.markBoost({seq:3,boost:false});
 frame(1,'active',{ack:3,turn:1,heading:.5,score:1,boost:false});
 assert.match(text.textContent,/4\/4/);
 $('training-lesson-close').onclick();
 frame(1,'finished');
 assert.equal(recap.textContent,'Урок пройден. Действия: 3 из 3.');
 assert.equal(recap.dataset.replay,'1');
 frame(1,'finished');
 assert.equal(recap.hidden,false);
 stage.online=false;frame(1,'finished');
 assert.equal(recap.hidden,true);
 stage.online=true;frame(1,'finished');
 assert.equal(recap.dataset.replay,'1');
 frame(2,'countdown');
 assert.equal(recap.hidden,true);
 frame(2,'active');
 assert.match(text.textContent,/1\/4/);
 $('training-lesson-close').onclick();
 frame(2,'finished');
 assert.equal(recap.textContent,'Подсказки пропущены. Действия: 0 из 3.');
 api.resetTrainingLesson();
 assert.equal(recap.hidden,true);
});

test('missing the deadline is not completing or skipping the lesson, and plain training gets no recap',()=>{
 const {api,frame,$}=fixture(),recap=$('training-lesson-recap');
 frame(1,'finished');
 assert.equal(recap.hidden,true);
 api.arm(makeTrainingLesson());
 frame(1,'active');
 frame(1,'settling');
 assert.equal(recap.hidden,true);
 frame(1,'finished');
 assert.match(recap.textContent,/Раунд закончился. Действия: 0 из 3./);
});

test('interrupted practice keeps the verified step but asks to wait until the game feed returns',()=>{
 const {api,stage,frame,$}=fixture();
 api.arm(makeTrainingLesson());
 const hud=$('training-lesson'),text=$('training-lesson-text');
 frame(1,'active');
 assert.equal(hud.dataset.step,'turn');
 stage.inputActive=false;frame(1,'active');
 assert.equal(hud.hidden,false);
 assert.equal(hud.hasAttribute('data-awaiting-lesson'),true);
 assert.match(text.textContent,/Ждём связи/);
 stage.inputActive=true;frame(1,'active');
 assert.equal(hud.hasAttribute('data-awaiting-lesson'),false);
 assert.equal(hud.dataset.step,'turn');
 assert.match(text.textContent,/1\/4/);
});
