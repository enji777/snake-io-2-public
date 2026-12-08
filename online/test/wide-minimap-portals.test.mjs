import assert from 'node:assert/strict';
import {test} from 'node:test';
import {drawTrainingMapPortals,portalColor} from '../public/visual.js';

const map=Object.freeze({x:213,y:11,w:96,h:64,worldW:1536,worldH:1056});
const gates=Object.freeze([
 Object.freeze({id:'a',x:0,y:1056}),
 Object.freeze({id:'b',x:768,y:0}),
]);
const initial=Object.freeze({globalAlpha:.38,lineWidth:14,fillStyle:'#000001',
 strokeStyle:'#000002',font:'bold 15px system-ui',textAlign:'right',textBaseline:'alphabetic'});

function recorder(){
 const log=[],stack=[],g={...initial,
  save(){stack.push(Object.fromEntries(Object.keys(initial).map(k=>[k,this[k]])));log.push(['save']);},
  restore(){assert.equal(stack.length,1);Object.assign(this,stack.pop());log.push(['restore']);}};
 for(const type of ['beginPath','arc','fill','stroke','fillText']){
  g[type]=function(...args){log.push([type,...args,{fill:this.fillStyle,stroke:this.strokeStyle,
   width:this.lineWidth,alpha:this.globalAlpha,align:this.textAlign,baseline:this.textBaseline}]);};
 }
 return {g,log,stack};
}
const ops=(log,type)=>log.filter(entry=>entry[0]===type);
const centers=log=>ops(log,'arc').map(row=>row.slice(1,4));

test('wide minimap projects and insets portal marks and uses Cyrillic labels, not just color',()=>{
 const {g,log,stack}=recorder();
 drawTrainingMapPortals(g,map,gates);
 assert.deepEqual(centers(log),[[221,67,5.1],[261,19,5.1]]);
 const labels=ops(log,'fillText');
 assert.deepEqual(labels.map(row=>row[1]),['А','Б']);
 assert.deepEqual(labels.map(row=>row.at(-1).align),['center','center']);
 assert.deepEqual(labels.map(row=>row.at(-1).baseline),['middle','middle']);
 assert.deepEqual(ops(log,'stroke').map(row=>row.at(-1).stroke),[portalColor('a'),portalColor('b')]);
 assert.deepEqual(labels.map(row=>row.at(-1).alpha),[1,1]);
 assert.deepEqual(log[0],['save']);assert.deepEqual(log.at(-1),['restore']);
 assert.deepEqual(stack,[]);
 assert.deepEqual(Object.fromEntries(Object.keys(initial).map(k=>[k,g[k]])),initial);
});

test('only an exact available arrival ID adds a steady outline without changing labels',()=>{
 const normal=recorder(),a=recorder(),b=recorder(),again=recorder();
 drawTrainingMapPortals(normal.g,map,gates);
 drawTrainingMapPortals(a.g,map,gates,'a');
 drawTrainingMapPortals(b.g,map,gates,'b');
 drawTrainingMapPortals(again.g,map,gates,'b');
 assert.deepEqual(centers(a.log),[[221,67,7],[221,67,5.1],[261,19,5.1]]);
 assert.deepEqual(centers(b.log),[[221,67,5.1],[261,19,7],[261,19,5.1]]);
 assert.deepEqual(ops(b.log,'stroke').map(row=>row.at(-1).stroke),
  [portalColor('a'),'#fff2bd',portalColor('b')]);
 assert.deepEqual(ops(normal.log,'fillText'),ops(b.log,'fillText'));
 assert.deepEqual(b.log,again.log);
 for(const id of ['А','B','b ',true,1]){
  const invalid=recorder();drawTrainingMapPortals(invalid.g,map,gates,id);
  assert.deepEqual(invalid.log,normal.log);
 }
});

test('absent, invalid and duplicate gates never invent markers',()=>{
 const one=recorder();
 drawTrainingMapPortals(one.g,map,[
  {id:'a',x:-1,y:0},null,{id:'b',x:Infinity,y:0},{id:'__proto__',x:0,y:0},
  gates[0],{id:'a',x:42,y:90},
 ],'b');
 assert.deepEqual(centers(one.log),[[221,67,5.1]]);
 assert.deepEqual(ops(one.log,'fillText').map(row=>row[1]),['А']);
 const none=recorder();
 for(const [m,points] of [[null,gates],[{...map,w:95},gates],[{...map,worldH:0},gates],
   [map,undefined],[map,[]],[map,[{id:'b',x:1,y:1057}]]])
  drawTrainingMapPortals(none.g,m,points,'b');
 assert.deepEqual(none.log,[]);
});
