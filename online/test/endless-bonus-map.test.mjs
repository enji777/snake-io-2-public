import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drawEndlessMapPickups} from '../public/visual.js';

function recorder(){
 const events=[],state={strokeStyle:'#001122',globalAlpha:.25},stack=[];
 const g={...state};
 for(const n of ['arc','fillText','beginPath','stroke','fill','moveTo','lineTo','quadraticCurveTo','closePath'])
  g[n]=(...args)=>{events.push([n,...args,g.strokeStyle]);};
 g.save=()=>stack.push(Object.fromEntries(Object.keys(state).map(k=>[k,g[k]])));
 g.restore=()=>Object.assign(g,stack.pop());
 return {g,events,stack,state};
}
const map={x:200,y:11,w:96,h:64,worldW:1024,worldH:704};
test('Endless minimap maps off-screen pickups, insets them and paints no more than two',()=>{
 const {g,events,stack,state}=recorder();
 drawEndlessMapPickups(g,map,[{kind:'speed',x:900,y:352},{kind:'double',x:1024,y:0},{kind:'magnet',x:0,y:0}]);
 assert.deepEqual(events.filter(x=>x[0]==='arc').map(x=>x.slice(1,4)),[[284.375,43,5.5],[289,18,5.5]]);
 assert.deepEqual(events.filter(x=>x[0]==='fillText').map(x=>[x[1],x.at(-1)]),[['×2','#b8f9c5']]);
 const bolt=events.filter(x=>['moveTo','lineTo'].includes(x[0]));
 assert.equal(bolt.length,6);
 assert.ok(bolt.every(([,x,y,color])=>Math.abs(x-284.375)<=3&&Math.abs(y-43)<=4&&color==='#ffde82'));
 assert.equal(Math.min(...bolt.map(x=>x[2])),39);
 assert.equal(Math.max(...bolt.map(x=>x[2])),47);
 assert.deepEqual(events.filter(x=>x[0]==='closePath'),[['closePath','#ffde82']]);
 assert.equal(stack.length,0);assert.equal(g.globalAlpha,state.globalAlpha);assert.equal(g.strokeStyle,state.strokeStyle);
});
test('Endless minimap never draws an invented pickup from malformed or empty data',()=>{
 const {g,events}=recorder();
 drawEndlessMapPickups(g,map,[null,{kind:'speed',x:1025,y:80},{kind:'double',x:120,y:NaN},{kind:'shield',x:0,y:0}]);
 drawEndlessMapPickups(g,map,[]);
 assert.deepEqual(events,[]);
 drawEndlessMapPickups(g,map,[{kind:'magnet',x:0,y:704}]);
 assert.deepEqual(events.find(x=>x[0]==='arc').slice(1,4),[207,68,5.5]);
 assert.ok(events.some(x=>x[0]==='quadraticCurveTo'&&x.at(-1)==='#9dfbff'));
});
