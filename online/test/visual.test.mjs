import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectFoodBursts,collectImpacts,drawFood,drawFoodBursts,drawHead,drawImpacts,drawPortalGate,drawPortalArrival,drawMagnetPickup,drawBodyShieldPickup} from '../public/visual.js';

test('collision cue is edge-triggered and not emitted on removal or phase reset',()=>{
  const player={id:'a',x:10,y:15,color:'#fff',alive:true};
  const {next}=collectImpacts(new Map(),[player],9);
  const event=collectImpacts(next,[{...player,alive:false}],10);
  assert.deepEqual(event.impacts,[{x:10,y:15,color:'#fff',at:10}]);
  assert.deepEqual(collectImpacts(event.next,[{...player,alive:false}],11).impacts,[]);
  assert.deepEqual(collectImpacts(new Map([['a',player]]),[],11).impacts,[]);
  assert.deepEqual(collectImpacts(new Map([['a',player]]),[{...player,alive:false}],11,true).impacts,[]);
});
test('collision cues are bounded and expire with reduced motion without drawing',()=>{
  const players=Array.from({length:14},(_,id)=>({id,x:id,y:0,color:'#fff',alive:true}));
  const {next}=collectImpacts(new Map(),players,0);
  const {impacts}=collectImpacts(next,players.map(p=>({...p,alive:false})),1);
  assert.equal(impacts.length,8);
  drawImpacts(null,impacts,422,true);
  assert.equal(impacts.length,0);
});

test('food effects follow scores; no effects on reset, replacement or paused art',()=>{
 const old={id:'a',x:10,y:15,color:'#fff',alive:true,score:1};
 const self={...old,x:13,score:2};
 const prev=new Map([[old.id,old]]);
 assert.deepEqual(collectFoodBursts(prev,[self],50),[{x:13,y:15,color:'#fff',at:50}]);
 assert.deepEqual(collectFoodBursts(prev,[self],50,true),[]);
 assert.deepEqual(collectFoodBursts(prev,[{...self,id:'b'}],50),[]);
 const bursts=collectFoodBursts(prev,[self],50);
 drawFoodBursts(null,bursts,311,true);
 assert.equal(bursts.length,0);
});

test('own confirmed pickup keeps its exact score delta even with simultaneous peers',()=>{
 const actors=Array.from({length:8},(_,id)=>({id:String(id),x:id,y:0,color:'#fff',alive:true,score:1}));
 const prior=new Map(actors.map(p=>[p.id,p]));
 const changed=actors.map(p=>({...p,score:p.id==='0'?4:2}));
 const bursts=collectFoodBursts(prior,changed,50,false,'0');
 assert.equal(bursts.length,6);
 assert.deepEqual(bursts.at(-1),{x:0,y:0,color:'#fff',at:50,points:3});
 assert.equal(bursts.filter(x=>x.points!==undefined).length,1);
 assert.deepEqual(collectFoodBursts(prior,changed,50,true,'0'),[]);
});

test('one visible pickup label outlasts the halo, then expires; quiet never draws it',()=>{
 const events=[{x:4,y:40,at:10,color:'#fff',points:1},{x:7,y:40,at:80,color:'#fff',points:3}];
 const text=[];
 const g={save(){},restore(){},fillText(value){text.push(value);},strokeText(){},
  beginPath(){},arc(){},stroke(){},moveTo(){},fill(){}};
 drawFoodBursts(g,events,360,false);
 assert.deepEqual(text,['+3']);
 drawFoodBursts(null,events,561,true);
 assert.equal(events.length,0);
});

test('only bodies wholly outside a cropped camera are skipped',async()=>{
 const {makeTrailVisibility}=await import('../public/visual.js');
 const see=makeTrailVisibility(),view={x:100,y:100,width:200,height:200};
 assert.equal(see(400,200,[[390,200],[386,200]],null,view),false);
 assert.equal(see(330,200,[[315,200]],null,view),true,'preserve outline near edge');
 assert.equal(see(400,200,[[40,200]],null,view),true,'a segment crosses the camera');
 assert.equal(see(400,200,[[390,200]],{x:80,y:200,body:[[60,200]]},view),true,'an interpolated leg may cross');
 assert.equal(see(400,200,[[390,200]],{x:80,y:200,body:[]},view),true,'shift fallback head crosses');
 assert.equal(see(400,200,[[390,200]],{x:420,y:200,body:[[410,200]]},view),false);
 assert.equal(see(400,200,[[NaN,200]],null,view),true,'unknown geometry stays on the safe path');
 assert.equal(see(400,200,[[390,200]],null,{...view,width:0}),true);
});

function tracedCanvas(){
 const strokes=[],points=[];
 const g={globalAlpha:.8,lineCap:'butt',
  save(){this.held={alpha:this.globalAlpha,cap:this.lineCap};},
  restore(){this.globalAlpha=this.held.alpha;this.lineCap=this.held.cap;},
  beginPath(){},arc(){},ellipse(){},fill(){},moveTo(){},lineTo(){},
  quadraticCurveTo(...parts){points.push(parts);},
  stroke(){strokes.push(this.strokeStyle);}
 };
 return {g,strokes,points};
}
test('boost wake is arena-specific, bounded and absent when effects are reduced',()=>{
 const head={x:100,y:80,heading:0,own:true,boost:true,color:'#57f4b4'};
 for(const [arena,colors] of [['night',['#f9a34f','#fff2a1']],['ice',['#328eec','#d2fbff']]]){
  const {g,strokes,points}=tracedCanvas();
  drawHead(g,{...head,arena},false);
  assert.deepEqual(strokes.slice(0,2),colors);
  assert.deepEqual(points.map(path=>path[2]),[67,67]);
  assert.equal(g.globalAlpha,.8);
  assert.equal(g.lineCap,'butt');
 }
 const {g,strokes,points}=tracedCanvas();
 drawHead(g,{...head,arena:'ice'},true);
 assert.equal(points.length,0);
 assert.equal(strokes.length,2,'only head outline and own ring remain');
});
test('collision sparks keep canvas state and expire at 420 ms',()=>{
 const {g,strokes}=tracedCanvas();
 const events=[{x:20,y:20,at:0,color:'#ffe944'}];
 drawImpacts(g,events,419,false);
 assert.equal(strokes.length,2);
 assert.equal(g.globalAlpha,.8);
 assert.equal(g.lineCap,'butt');
 drawImpacts(g,events,420,false);
 assert.equal(events.length,0);
 assert.equal(strokes.length,2);
});

test('cropped impact culling preserves every possibly visible stroke and expiry',()=>{
 const view={x:100,y:100,width:200,height:200};
 const hits=[{x:201,y:201,at:0,color:'#111'},{x:51,y:200,at:0,color:'#222'},
  {x:43,y:200,at:0,color:'#333'},{x:100,y:500,at:0,color:'#444'}];
 const {g,strokes}=tracedCanvas();
 drawImpacts(g,hits,410,false,view);
 assert.deepEqual(strokes,['#111','#111','#222','#222']);
 assert.equal(hits.length,4,'visibility must not shorten event life');
 drawImpacts(g,hits,420,false,view);
 assert.equal(hits.length,0);
 const full=tracedCanvas();
 drawImpacts(full.g,[{x:100,y:500,at:0,color:'#444'}],100,false);
 assert.deepEqual(full.strokes,['#444','#444']);
});

test('cropped pickup culling skips remote halos but preserves overlapping rims and own points',()=>{
 const view={x:100,y:100,width:200,height:200};
 const events=[{x:78,y:190,at:0,color:'#111'},{x:40,y:200,at:0,color:'#222',points:2},
  {x:500,y:200,at:0,color:'#333'}],arcs=[],text=[];
 const g={save(){},restore(){},fillText(value){text.push(value);},strokeText(){},
  beginPath(){},arc(...args){arcs.push(args[0]);},stroke(){},moveTo(){},fill(){}};
 drawFoodBursts(g,events,250,false,view);
 assert.equal(arcs.length,5,'only the edge halo and its four sparks are drawn');
 assert.ok(arcs.every(x=>x>=56&&x<=100));
 assert.deepEqual(text,['+2'],'the independent text layer is unchanged');
 drawFoodBursts(g,events,500,true,view);
 assert.equal(events.length,0);
});

test('food classifies tint once per pellet and keeps path order on overlaps',()=>{
 const food=[[10,10],[11,10],[12,10],[13,10],[14,10],[15,10]],reads=[],layers=[];
 const tints=new Proxy([3,3,undefined,NaN,8,2],{get:(list,key,receiver)=>{
  reads.push(key);return Reflect.get(list,key,receiver);
 }});
 const g={fillStyle:'',clearRect(){},beginPath(){this.path=[];},moveTo(){},
  arc(x,y,r){this.path.push([x,y,r]);},fill(){layers.push([this.fillStyle,this.path]);}};
 drawFood(g,food,320,500,tints);
 assert.deepEqual(reads,['0','1','2','3','4','5']);
 assert.deepEqual(layers.map(([color,path])=>[color,path.map(row=>row[0])]),[
  ['#142238',[10,11,12,13,14,15]],
  ['#ffd051',[]],['#ff75a9',[]],['#66e4ff',[12,15]],['#b68aff',[10,11,13]],['#aaf263',[14]],
  ['#fffbecdd',[8.5,9.5,10.5,11.5,12.5,13.5]]
 ]);
});

test('wide world cues skip remote paths, retaining edge-intersecting cues and expiry',()=>{
 const view={x:100,y:100,width:200,height:200},arcs=[];
 const g={save(){},restore(){},beginPath(){},arc(...a){arcs.push(a);},stroke(){},fill(){},moveTo(){},lineTo(){},
  quadraticCurveTo(){},closePath(){},fillText(){}};
 const art=[drawPortalGate,drawMagnetPickup,drawBodyShieldPickup,drawPortalArrival];
 for(const draw of art)draw(g,{id:'a',x:20,y:190},630,false,view);
 assert.equal(arcs.length,0);
 for(const draw of art)draw(g,{id:'a',x:90,y:190},630,false,view);
 assert.ok(arcs.length>4);
 const old=arcs.length;
 drawPortalArrival(g,{x:220,y:190},660,false,view);
 assert.equal(arcs.length,old);
});
