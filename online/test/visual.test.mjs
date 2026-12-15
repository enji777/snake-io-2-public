import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectFoodBursts,collectImpacts,drawFood,drawFoodBursts,drawHead,drawImpacts,drawPortalGate,drawPortalArrival,drawMagnetPickup,drawBodyShieldPickup,drawGameplayPickup,drawEndlessMapPickups,makeSpeedBoltIcon} from '../public/visual.js';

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
 for(const [arena,color] of [['night','#fff2a1'],['ice','#d2fbff']]){
  const {g,strokes,points}=tracedCanvas(),lines=[];
  g.lineTo=(...args)=>lines.push(args);
  drawHead(g,{...head,arena},true);
  assert.equal(points.length,0,'no curved wake');
  assert.deepEqual(strokes,['#132437',color,'#25334c','#fff5b4']);
  assert.deepEqual(lines,[[79,80],[75,85]],'only a short fixed mark behind the head');
  const idle=tracedCanvas();drawHead(idle.g,{...head,arena,boost:false},true);
  assert.deepEqual(idle.strokes,['#25334c','#fff5b4'],'no mark when not boosting');
 }
});
test('own confirmed spawn protection is a segmented cue even with reduced effects',()=>{
 const head={x:100,y:80,heading:0,own:true,shield:true,color:'#57f4b4'};
 const own=tracedCanvas(),segments=[];
 own.g.arc=(x,y,r,start,end)=>{if(r===17.4)segments.push([x,y,start,end]);};
 drawHead(own.g,{...head,spawnShield:true},true);
 assert.equal(segments.length,4);
 assert.ok(segments.every(([x,y,a,b])=>x===100&&y===80&&b-a<Math.PI/2));
 assert.deepEqual(own.strokes,['#25334c','#fff5b4','#7af7e7']);
 for(const notActive of [{...head,spawnShield:false},{...head,own:false,spawnShield:true}]){
  const next=tracedCanvas();drawHead(next.g,notActive,false);
  assert.ok(!next.strokes.includes('#7af7e7'));
 }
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

test('server-confirmed wall and body impacts are visually distinct and never optimistic',()=>{
 const old={id:'a',x:1000,y:210,color:'#55e1bd',alive:true},world={width:1024,height:704};
 const dead={...old,x:1019,y:212,alive:false,defeat:'wall'};
 const read=(record)=>collectImpacts(new Map([[old.id,old]]),[record],20,false,world).impacts;
 const wall=read(dead),body=read({...dead,defeat:'snake'});
 assert.deepEqual(wall,[{x:1016,y:212,color:old.color,at:20,wall:'right'}]);
 assert.deepEqual(body,[{x:1000,y:210,color:old.color,at:20,bodyHit:true}]);
 assert.deepEqual(read({...dead,alive:true}),[]);
 assert.equal(read({...dead,x:200})[0].wall,undefined);
 const a=tracedCanvas(),b=tracedCanvas(),wallEndpoints=[];
 a.g.lineTo=(x,y)=>wallEndpoints.push([x,y]);
 drawImpacts(a.g,wall,80,false);drawImpacts(b.g,body,80,false);
 assert.deepEqual(a.strokes,['#ffad42','#ffe0a2']);
 assert.deepEqual(b.strokes,[old.color,'#f6e8ff']);
 assert.equal(wallEndpoints.length,5);assert.ok(wallEndpoints.every(([x])=>x<1016));
 const quiet=tracedCanvas();drawImpacts(quiet.g,wall,80,true);
 assert.deepEqual(quiet.strokes,[]);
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
  ['#66e4ff',[12,15]],['#b68aff',[10,11,13]],['#aaf263',[14]],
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

test('the focused snake label contrast and measured width are bounded, with no work for other heads',async()=>{
 const {drawFocusedSnakeLabel}=await import('../public/visual.js');
 const logged=[];const g={save(){logged.push('save');},restore(){logged.push('restore');},
   beginPath(){},fill(){},stroke(){logged.push(['outline',this.strokeStyle]);},
   rect(...args){logged.push(args);},fillText(...args){logged.push(args);},
   measureText(){logged.push('measure');return {width:380};}};
 assert.equal(drawFocusedSnakeLabel(g,{x:40,y:80},'other'),false);
 assert.deepEqual(logged,[]);
 assert.deepEqual(drawFocusedSnakeLabel(g,{x:68,y:80,own:true},'long name'),{left:0,top:38,right:136,bottom:60});
 assert.deepEqual(drawFocusedSnakeLabel(g,{x:80,y:80,watched:true},'long name'),{left:12,top:38,right:148,bottom:60});
 assert.equal(logged.filter(x=>x==='measure').length,1);
 assert.ok(logged.some(r=>Array.isArray(r)&&r.join(',')==='1,39,134,20'));
 assert.ok(logged.some(r=>Array.isArray(r)&&r.join(',')==='outline,#ffdd8a'));
 assert.ok(logged.some(r=>Array.isArray(r)&&r.join(',')==='outline,#7dedff'));
 assert.ok(logged.some(r=>Array.isArray(r)&&r.join(',')==='long name,68,54,120'));
 assert.equal(logged.at(-1),'restore');
});

test('the focused label stays inside the camera on all four arena edges',async()=>{
 const {drawFocusedSnakeLabel}=await import('../public/visual.js');
 const paints=[];
 const g={save(){},restore(){},beginPath(){},fill(){},stroke(){},rect(){},
   fillText(...args){paints.push(args);},measureText(){return {width:119};}};
 const view={x:100,y:100,width:320,height:200};
 for(const [x,y] of [[101,102],[418,102],[102,298],[418,298]]){
  const badge=drawFocusedSnakeLabel(g,{x,y,own:true},'wide nickname',view);
  assert.ok(badge.left>=view.x+2&&badge.right<=view.x+view.width-2);
  assert.ok(badge.top>=view.y+2&&badge.bottom<=view.y+view.height-2);
  if(y===102)assert.ok(badge.top>=y+19,'below a player at the top');
  else assert.ok(badge.bottom<y-16,'above a player at the bottom');
 }
 assert.ok(paints.every(args=>args[3]===120));
});

test('speed uses the same bounded font-free silhouette on arena and minimap',()=>{
 const trace=[],texts=[];
 let depth=0;
 const g={save(){depth++;},restore(){depth--;},beginPath(){},arc(){},fill(){},stroke(){},
  moveTo(x,y){trace.push([x,y]);},lineTo(x,y){trace.push([x,y]);},closePath(){},
  fillText(label){texts.push(label);}};
 const speed={kind:'speed',x:50,y:50};
 drawGameplayPickup(g,speed);
 assert.equal(depth,0);assert.equal(trace.length,12);assert.deepEqual(texts,[]);
 const clipped=trace.splice(0,6);
 assert.deepEqual(clipped,[[50,31],[66,41],[66,58],[50,69],[34,58],[34,41]]);
 const arena=trace.splice(0,6).map(([x,y])=>[(x-50)/9,(y-50)/9]);
 drawEndlessMapPickups(g,{x:10,y:20,w:80,h:80,worldW:100,worldH:100},[speed]);
 assert.equal(depth,0);assert.equal(trace.length,6);assert.deepEqual(texts,[]);
 trace.forEach(([x,y],i)=>{
  assert.ok(Math.abs((x-50)/4-arena[i][0])<1e-10);
  assert.ok(Math.abs((y-60)/4-arena[i][1])<1e-10);
 });
 drawGameplayPickup(g,{...speed,kind:'double'});
 assert.deepEqual(texts,['×2']);
 trace.length=0;
 drawGameplayPickup(g,speed,{x:150,y:150,width:80,height:80});
 assert.deepEqual(trace,[]);
});

test('the accessible power label can accompany one decorative vector built from the canvas shape',()=>{
 const createElementNS=(ns,name)=>({ns,name,attributes:{},children:[],
  setAttribute(key,value){this.attributes[key]=value;},append(el){this.children.push(el);}});
 assert.equal(makeSpeedBoltIcon({}),null);
 const svg=makeSpeedBoltIcon({createElementNS});
 assert.equal(svg.attributes.focusable,'false');
 assert.equal(svg.children[0].attributes.fill,'currentColor');
 const expected=svg.children[0].attributes.points.split(' ').map(p=>p.split(',').map(Number));
 const actual=[],g={save(){},restore(){},beginPath(){},arc(){},fill(){},stroke(){},closePath(){},
  moveTo(x,y){actual.push([x/9,y/9]);},lineTo(x,y){actual.push([x/9,y/9]);}};
 drawGameplayPickup(g,{kind:'speed',x:0,y:0});
 assert.equal(actual.length,12);
 actual.splice(0,6); // Shell is drawn first; the following six points are the shared bolt.
 assert.equal(expected.length,actual.length);
 expected.forEach(([x,y],i)=>{
  assert.ok(Math.abs(x-actual[i][0])<1e-10);
  assert.ok(Math.abs(y-actual[i][1])<1e-10);
 });
});

test('clearing an empty food layer performs no path work',()=>{
 const clears=[],g={clearRect(...args){clears.push(args);}};
 drawFood(g,[],320,500);
 assert.deepEqual(clears,[[0,0,320,500]]);
});
