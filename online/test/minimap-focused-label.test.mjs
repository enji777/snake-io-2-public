import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');

function renderer(width=320){
 const calls=[];
 const ctx={setTransform(){},fillRect(...args){calls.push(args);},strokeRect(){},beginPath(){},arc(){},fill(){},stroke(){},moveTo(){},lineTo(){}};
 const viewport={width,height:344};
 const scope={ctx,viewport,canvas:{...viewport},worldW:1024,worldH:704,minimapAnchor:0,drawTrainingMapPortals:null,drawTrainingMapPickups:null};
 const minimap=runInNewContext(client.slice(client.indexOf('function minimap(view'),client.indexOf('function canDrawArena('))+'\nminimap',scope);
 return (box,focus={x:175,y:92})=>{
  calls.length=0;
  minimap({x:0,y:0,...viewport,portrait:true},focus,false,true,null,null,null,null,false,null,box);
  return calls.at(0)?.[0]??null;
 };
}

test('map prefers the free corner when the focus label, not the head, occupies the right corner',()=>{
 const draw=renderer();
 assert.equal(draw(null),213);
 assert.equal(draw({left:109,right:241,top:51,bottom:72}),11);
 assert.equal(draw({left:109,right:205,top:51,bottom:72}),11,'keeps margin before switching back');
 assert.equal(draw({left:109,right:192,top:93,bottom:114}),213,'usual corner returns when clear');
});

test('the map hides if both corners would cover the focus badge',()=>{
 const draw=renderer(212);
 assert.equal(draw({left:94,right:185,top:52,bottom:73},{x:140,y:100}),null);
});
