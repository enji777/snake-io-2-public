import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');

test('settings validate strict booleans and map modes without overriding OS motion preference',()=>{
 const desired=new Map([['snake.preferences.v1','{"reduce":"yes","left":true,"lightRender":"yes","frameDetail":"yes","touchAim":"yes","minimap":"bogus","token":"ignore me"}']]);
 const handlers={};
 const elem=id=>({id,checked:false,addEventListener(type,run){handlers[id+type]=run;}});
 const boost={id:'boost'},telemetry={id:'telemetry'},bar={firstElementChild:telemetry,lastElementChild:boost,
  prepend(){this.firstElementChild=boost;this.lastElementChild=telemetry;},
  append(){this.firstElementChild=telemetry;this.lastElementChild=boost;}};
 boost.parentElement=bar;
 const elements={'pref-reduce':elem('reduce'),'pref-left':elem('left'),'pref-light-render':elem('light'),'pref-frame-detail':elem('detail'),'pref-touch-aim':elem('touch'),'pref-minimap':elem('map'),boost};
 const reduced={matches:true,addEventListener(type,run){handlers['motion'+type]=run;}};
 let quiet=false;
 const scope={session:null,resetFrameTiming(){},reduced,$:id=>elements[id],localStorage:{getItem:key=>desired.get(key),setItem:(k,v)=>desired.set(k,v)},
 document:{documentElement:{toggleAttribute(key,enabled){assert.equal(key,'data-snake-quiet');quiet=enabled;}}}};
 runInNewContext(client.slice(client.indexOf('const preferencesKey='),client.indexOf('function focusArena(')),scope);
 assert.equal(elements['pref-reduce'].checked,false);
 assert.equal(elements['pref-left'].checked,true);
 assert.equal(elements['pref-light-render'].checked,false);
 assert.equal(elements['pref-frame-detail'].checked,false);
 assert.equal(elements['pref-touch-aim'].checked,false);
 assert.equal(elements['pref-minimap'].value,'auto');
 assert.equal(quiet,true);assert.equal(bar.firstElementChild,boost);
 reduced.matches=false;handlers.motionchange();assert.equal(quiet,false);
 elements['pref-reduce'].checked=true;elements['pref-left'].checked=false;handlers.reducechange();
 assert.equal(quiet,true);assert.equal(bar.lastElementChild,boost);
 const stored=JSON.parse(desired.get('snake.preferences.v1'));
 assert.deepEqual(stored,{reduce:true,left:false,lightRender:false,frameDetail:false,touchAim:false,minimap:'auto'});
 elements['pref-light-render'].checked=true;handlers.lightchange();
 assert.deepEqual(JSON.parse(desired.get('snake.preferences.v1')),{reduce:true,left:false,lightRender:true,frameDetail:false,touchAim:false,minimap:'auto'});
 elements['pref-frame-detail'].checked=true;handlers.detailchange();
 assert.equal(JSON.parse(desired.get('snake.preferences.v1')).frameDetail,true);
 elements['pref-touch-aim'].checked=true;handlers.touchchange();
 assert.equal(JSON.parse(desired.get('snake.preferences.v1')).touchAim,true);
 for(const [input,expected] of [['always','always'],['off','off'],['not-a-mode','auto']]){
  elements['pref-minimap'].value=input;handlers.mapchange();
  assert.equal(JSON.parse(desired.get('snake.preferences.v1')).minimap,expected);
  assert.equal(elements['pref-minimap'].value,expected);
 }
});

test('keyboard controls do not intercept native fields and release on UI focus',()=>{
 const events={},doc={},canvas={addEventListener:(name,fn)=>events['board'+name]=fn},body={},boost={},nativeControl={},sync=[],angles=[],marker={hidden:false};
 const scope={canvas,touchAimMarker:marker,boostControl:boost,document:Object.assign(doc,{body,addEventListener:(name,fn)=>events['doc'+name]=fn}),
  gameInputPageActive:()=>true,addEventListener:(name,fn)=>events[name]=fn,online:true,session:{id:'own'},snapshot:{players:[{id:'own',alive:true}]},roundPlaying:()=>true,boostKeys:new Set(),keys:new Set(),steeringSource:null,
  syncBoostInput:()=>sync.push([...scope.boostKeys]),setAngle:v=>angles.push(v),
  $:()=>null,clearGameInput(){scope.boostKeys.clear();scope.keys.clear();sync.push([]);}};
 runInNewContext(client.slice(client.indexOf('const directions='),client.indexOf('function aim(')),scope);
 const event=(code,target)=>({code,target,prevented:false,preventDefault(){this.prevented=true;}});
 const native=event('Space',nativeControl);events.keydown(native);assert.equal(native.prevented,false);
 events.keydown(event('KeyA',nativeControl));assert.deepEqual(angles,[]);assert.equal(marker.hidden,false);
 const arena=event('Space',canvas);events.keydown(arena);assert.equal(arena.prevented,true);assert.deepEqual(sync.at(-1),['Space']);
 events.docfocusin({target:nativeControl});assert.deepEqual(sync.at(-1),[]);
 events.keydown(event('Enter',boost));assert.deepEqual(sync.at(-1),['Enter']);
 events.keyup(event('Enter',boost));assert.deepEqual(sync.at(-1),[]);
 events.keydown(event('ArrowRight',canvas));assert.equal(angles.at(-1),0);assert.equal(marker.hidden,true);
 events.keydown(event('ArrowUp',canvas));assert.equal(angles.at(-1),-Math.PI/4);
 events.keydown(event('KeyD',canvas));assert.equal(angles.at(-1),-Math.PI/4);
 events.keydown(event('KeyA',canvas));assert.equal(angles.at(-1),-Math.PI/2);
 events.keyup(event('ArrowRight',canvas));assert.equal(angles.at(-1),-Math.PI/2);
 events.keyup(event('KeyA',canvas));assert.equal(angles.at(-1),-Math.PI/4);
 events.keyup(event('KeyD',canvas));assert.equal(angles.at(-1),-Math.PI/2);
 events.keydown(event('KeyD',canvas));assert.equal(angles.at(-1),-Math.PI/4);
 scope.steeringSource='pointer';
 const old=angles.length;
 events.keyup(event('KeyD',canvas));assert.equal(angles.length,old);assert.equal(scope.keys.has('KeyD'),false);
 events.keydown(event('KeyD',canvas));assert.equal(scope.steeringSource,'keyboard');assert.equal(angles.at(-1),-Math.PI/4);
 events.keyup(event('KeyD',canvas));assert.equal(angles.at(-1),-Math.PI/2);

});

test('either held keyboard boost key keeps boost active until the last release',()=>{
 const events={},canvas={addEventListener:(name,fn)=>events['board'+name]=fn},boost={},body={},boostKeys=new Set(),sync=[];
 const scope={canvas,boostControl:boost,document:{body,addEventListener(){}},
  gameInputPageActive:()=>true,addEventListener:(name,fn)=>events[name]=fn,online:true,session:{id:'own'},snapshot:{players:[{id:'own',alive:true}]},
  roundPlaying:()=>true,boostKeys,keys:new Set(),syncBoostInput:()=>sync.push(boostKeys.size),
  clearGameInput(){boostKeys.clear();},
  $:()=>null};
 runInNewContext(client.slice(client.indexOf('const directions='),client.indexOf('function aim(')),scope);
 const event=(code,target=boost,repeat=false)=>({code,target,repeat,preventDefault(){}});
 for(const first of ['Space','Enter']){
  const last=first==='Space'?'Enter':'Space',start=sync.length;
  events.keydown(event(first));events.keydown(event(first,boost,true));events.keydown(event(last));
  events.keyup(event(first));events.keyup(event(last));
  assert.deepEqual(sync.slice(start),[1,2,1,0]);
 }
 events.keydown(event('Enter',canvas));assert.equal(boostKeys.size,0);
});

test('blur cleanup releases captures from both controls before resetting boost',()=>{
 const captured=[],keys=new Set(['ArrowLeft']);
 let lessonInterrupts=0,releasedAim;
 const control=label=>({hasPointerCapture:()=>true,releasePointerCapture:id=>captured.push([label,id])});
 const scope={canvas:control('arena'),boostControl:control('boost'),keys,trackedPointer:3,boostPointer:7,boostKeys:new Set(['Space','Enter']),steeringSource:'keyboard',
  boosting:true,angle:Math.PI,queue:{lastAim:()=>Math.PI/2},
  hideTouchAim(){},lesson:{interrupt(){lessonInterrupts++;}},setBoost:value=>{assert.equal(value,false);releasedAim=scope.angle;}};
 runInNewContext(client.slice(client.indexOf('function clearGameInput('),client.indexOf('const roundPlaying='))+'\nclearGameInput();',Object.assign(scope,{controlEpoch:0}));
 assert.deepEqual(captured,[['arena',3],['boost',7]]);
 assert.equal(lessonInterrupts,1);assert.equal(releasedAim,Math.PI/2);
 assert.deepEqual([scope.trackedPointer,scope.boostPointer],[null,null]);assert.equal(scope.boostKeys.size,0);assert.equal(keys.size,0);assert.equal(scope.steeringSource,null);
 scope.angle=-Math.PI/2;scope.steeringSource='pointer';scope.boosting=false;
 runInNewContext(client.slice(client.indexOf('function clearGameInput('),client.indexOf('const roundPlaying='))+'\nclearGameInput();',scope);
 assert.equal(scope.angle,Math.PI/2);
 assert.equal(scope.steeringSource,null);
});

test('lighter graphics caps the backing resolution independently of layout and frame cadence',()=>{
 const begin=client.indexOf('function presentationSize('),end=client.indexOf('function syncViewport(',begin);
 const size=runInNewContext(client.slice(begin,end)+'\npresentationSize');
 const rect={width:390,height:520};
 const normal=size(rect,3,1024,false),light=size(rect,3,1024,true);
 assert.equal(normal.width,780);assert.equal(normal.height,1040);
 assert.equal(light.width,390);assert.equal(light.height,520);
 assert.equal(light.width*light.height/ (normal.width*normal.height),.25);
 assert.equal(size(rect,NaN,1024,false).width,390);
 assert.equal(size({width:2000,height:2000},2,1024,false).height,1250);
 assert.equal(size(rect,.8,1024,true).width,312);
 assert.deepEqual(rect,{width:390,height:520});
});

test('touch marker is local, opt-in and clamped without claiming another finger',()=>{
 const marker={hidden:true,style:{}};
 const scope={touchAimMarker:marker,preferences:{touchAim:false},online:true,session:{},
  trackedPointer:4,roundPlaying:()=>true};
 const paint=runInNewContext(client.slice(client.indexOf('function hideTouchAim('),client.indexOf('function aim('))+'\npaintTouchAim',scope);
 const rect={left:10,top:50,width:300,height:500},touch={pointerType:'touch',pointerId:4,clientX:149,clientY:180};
 paint(touch,rect);assert.equal(marker.hidden,true);
 scope.preferences.touchAim=true;
 paint(touch,rect);
 assert.equal(marker.hidden,false);
 assert.equal(marker.style.transform,'translate3d(139px,130px,0) translate(-50%,-50%)');
 paint({...touch,clientX:-15,clientY:900},rect);
 assert.equal(marker.style.transform,'translate3d(19px,481px,0) translate(-50%,-50%)');
 paint({...touch,pointerId:9},rect);assert.equal(marker.hidden,true);
 paint({...touch,pointerType:'mouse'},rect);assert.equal(marker.hidden,true);
 scope.online=false;
 paint(touch,rect);assert.equal(marker.hidden,true);
});

test('keyboard steering does not require boost but still requires a live own seat and usable connection',()=>{
 const events={},canvas={addEventListener:(name,fn)=>events['board'+name]=fn},boostControl={disabled:true},body={},angles=[],boosts=[];
 const own={id:'own',alive:true};
 const scope={canvas,boostControl,touchAimMarker:null,document:{body,addEventListener(){}},
  addEventListener:(name,fn)=>events[name]=fn,online:true,session:{id:'own'},
  snapshot:{players:[own]},roundPlaying:()=>true,gameInputPageActive:()=>true,
  keys:new Set(),boostKeys:new Set(),steeringSource:null,
  setAngle:value=>angles.push(value),syncBoostInput:()=>boosts.push(scope.boostKeys.size),clearGameInput(){},$:()=>null};
 runInNewContext(client.slice(client.indexOf('const directions='),client.indexOf('function aim(')),scope);
 const press=(code,target=canvas)=>{
  const e={code,target,prevented:false,preventDefault(){this.prevented=true}};
  events.keydown(e);events.keyup(e);return e.prevented;
 };
 assert.equal(press('Space'),true,'live arena reserves Space without an available boost');
 assert.equal(press('Space',body),true,'live game body does not scroll either');
 assert.equal(press('Space',{}),false,'unrelated focused controls keep normal Space');
 assert.equal(press('Enter',boostControl),false,'unavailable Enter remains unchanged');
 assert.deepEqual(boosts,[],'no boost hold or release is dispatched at zero mass');
 assert.equal(press('ArrowUp'),true);assert.equal(press('KeyA'),true);
 assert.deepEqual(angles,[-Math.PI/2,Math.PI]);
 own.alive=false;assert.equal(press('ArrowDown'),false);assert.equal(press('Space'),false);
 own.alive=true;scope.gameInputPageActive=()=>false;assert.equal(press('ArrowDown'),false);assert.equal(press('Space'),false);
 scope.gameInputPageActive=()=>true;scope.roundPlaying=()=>false;assert.equal(press('ArrowDown'),false);assert.equal(press('Space'),false);
 scope.roundPlaying=()=>true;scope.snapshot=null;assert.equal(press('ArrowDown'),false);assert.equal(press('Space'),false);
 assert.equal(angles.length,2);
 assert.deepEqual(boosts,[]);
 scope.snapshot={players:[own]};boostControl.disabled=false;
 assert.equal(press('Space'),true);assert.deepEqual(boosts,[1,0],'available boost still presses and releases');
});

test('media changes use one modern or legacy listener, without requiring an event API',()=>{
 const source=client.slice(client.indexOf('function watchMediaQuery('),client.indexOf('watchMediaQuery(reduced,'));
 const watch=runInNewContext(source+'\nwatchMediaQuery');
 const listener=()=>{};
 const calls=[];
 watch({addEventListener(...args){calls.push(args);},addListener(){assert.fail('duplicate media handler');}},listener);
 watch({addListener(...args){calls.push(args);}},listener);
 assert.doesNotThrow(()=>watch({},listener));
 assert.deepEqual(calls,[['change',listener],[listener]]);
});

test('spectator arrows work on the arena and camera buttons without stealing other shortcuts',()=>{
 const calls=[],events=new Map(),node=()=>({addEventListener(name,fn){events.set(this,[name,fn]);}});
 const canvas=node(),prev=node(),next=node(),elements={'spectator-prev':prev,'spectator-next':next};
 let available=true;
 const scope={canvas,$:id=>elements[id],cycleSpectatorView(previous){calls.push(previous);return available;}};
 const start=client.indexOf('function spectatorArrow(');
 const end=client.indexOf("\naddEventListener('keydown'",start);
 assert.ok(start>=0&&end>start);
 runInNewContext(client.slice(start,end),scope);
 const act=(currentTarget,code,fields={})=>{
  const e={code,target:currentTarget,currentTarget,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...fields};
  const [name,handler]=events.get(currentTarget);assert.equal(name,'keydown');
  handler(e);return e.defaultPrevented;
 };
 for(const target of [canvas,prev,next]){
  assert.equal(act(target,'ArrowLeft'),true);
  assert.equal(act(target,'ArrowRight'),true);
  for(const [code,fields] of [['ArrowLeft',{target:{}}],['ArrowLeft',{shiftKey:true}],
   ['ArrowRight',{ctrlKey:true}],['ArrowRight',{repeat:true}],['ArrowRight',{isComposing:true}],['KeyA',{}]])
   assert.equal(act(target,code,fields),false);
 }
 available=false;
 assert.equal(act(next,'ArrowRight'),false,'a stale camera does not own the arrow key');
 assert.deepEqual(calls,[true,false,true,false,true,false,false]);
});

test('canvas startup keeps window resize tracking with no working ResizeObserver',()=>{
 const begin=client.indexOf("if(typeof globalThis.ResizeObserver==='function')");
 const end=client.indexOf('function revealCompactArenaTop()',begin);
 assert.ok(begin>=0&&end>begin);
 for(const variant of ['missing','broken','working']){
  const calls=[],scope={canvas:{},syncViewport(){},addEventListener:(name,fn)=>calls.push([name,fn])};
  if(variant!=='missing')scope.ResizeObserver=class{
   constructor(fn){assert.equal(fn,scope.syncViewport);}
   observe(node){assert.equal(node,scope.canvas);if(variant==='broken')throw Error('disabled');calls.push(['observe',node]);}
  };
  runInNewContext(client.slice(begin,end),scope);
  assert.deepEqual(calls,variant==='working'?[['observe',scope.canvas],['resize',scope.syncViewport]]:[['resize',scope.syncViewport]]);
 }
});
