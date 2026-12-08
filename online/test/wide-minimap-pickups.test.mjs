import assert from 'node:assert/strict';
import {test} from 'node:test';
import {drawTrainingMapPickups} from '../public/visual.js';

const mobile=Object.freeze({x:213,y:11,w:96,h:64,worldW:1536,worldH:1056});
const initial=Object.freeze({globalAlpha:.38,lineCap:'butt',lineJoin:'bevel',lineWidth:14,
  fillStyle:'#000001',strokeStyle:'#000002',font:'bold 15px system-ui',textAlign:'center',textBaseline:'alphabetic'});
const types=['beginPath','moveTo','lineTo','quadraticCurveTo','closePath','fill','stroke','arc','fillRect','strokeRect','fillText'];

function recorder(){
 const log=[],stack=[],g={...initial,
  save(){stack.push(Object.fromEntries(Object.keys(initial).map(k=>[k,this[k]])));log.push(['save']);},
  restore(){assert.equal(stack.length,1);Object.assign(this,stack.pop());log.push(['restore']);}};
 for(const type of types)g[type]=function(...args){log.push([type,...args,{
  fill:this.fillStyle,stroke:this.strokeStyle,baseline:this.textBaseline,align:this.textAlign
 }]);};
 return {g,log,stack};
}
const ops=(log,type)=>log.filter(entry=>entry[0]===type);
const textCalls=log=>ops(log,'fillText').map(row=>row.slice(1));

test('the smallest wide map shows cyan magnet and purple shield labels in one separate row',()=>{
 const {g,log,stack}=recorder();
 drawTrainingMapPickups(g,mobile,null,null);
 assert.deepEqual(ops(log,'arc'),[],'legend icons are not world markers');
 const [panel]=ops(log,'fillRect');
 assert.deepEqual(panel.slice(1,5),[213,78,96,17]);
 const labels=textCalls(log);
 assert.deepEqual(labels.map(([label])=>label),['Магнит','Щит']);
 assert.equal(labels[0][2],labels[1][2]);
 assert.deepEqual(labels.map(row=>row.at(-1).fill),['#9dfbff','#e7c2ff']);
 for(const [label,x,y,maxWidth,styling] of labels){
  assert.ok(x>=mobile.x&&x+maxWidth<mobile.x+mobile.w,label+' fits inside the box');
  assert.ok(y>mobile.y+mobile.h&&y<panel[2]+panel[4]);
  assert.equal(styling.baseline,'middle');assert.equal(styling.align,'left');
 }
 assert.deepEqual(log[0],['save']);assert.deepEqual(log.at(-1),['restore']);
 assert.deepEqual(stack,[]);
 assert.deepEqual(Object.fromEntries(Object.keys(initial).map(k=>[k,g[k]])),initial);
});

test('world markers are projected, clamped inside the map at its edges, and use distinct outlines',()=>{
 const {g,log}=recorder();
 drawTrainingMapPickups(g,mobile,{x:0,y:1056},{x:768,y:0});
 assert.deepEqual(ops(log,'arc').map(row=>row.slice(1,4)),[[219,69,5.2],[261,17,5.2]]);
 const [first,second]=log.flatMap((row,i)=>row[0]==='arc'?[i]:[]);
 const magnet=log.slice(first,second),shield=log.slice(second,log.findIndex(row=>row[0]==='fillRect'));
 assert.equal(ops(magnet,'stroke').at(-1).at(-1).stroke,'#9dfbff');
 assert.equal(ops(shield,'stroke').at(-1).at(-1).stroke,'#e7c2ff');
 assert.equal(ops(magnet,'closePath').length,0);
 assert.equal(ops(shield,'closePath').length,1);
});

test('unavailable or malformed pickups leave no map marker and invalid geometry draws nothing',()=>{
 const {g,log}=recorder();
 drawTrainingMapPickups(g,mobile,{x:Infinity,y:30},{x:0,y:-1});
 assert.equal(ops(log,'arc').length,0);
 assert.equal(textCalls(log).length,2);
 const desktop={x:680,y:14,w:144,h:99,worldW:1536,worldH:1056};
 const valid=recorder();
 drawTrainingMapPickups(valid.g,desktop,null,{x:1536,y:1056});
 assert.deepEqual(ops(valid.log,'arc')[0].slice(1,4),[818,107,5.2]);
 const invalid=recorder();
 for(const map of [null,{...mobile,w:90},{...mobile,worldH:0},{...mobile,y:NaN}])
  drawTrainingMapPickups(invalid.g,map,{x:0,y:0},{x:0,y:0});
 assert.deepEqual(invalid.log,[]);
});
