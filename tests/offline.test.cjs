const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../dist/index.html'),'utf8');
const source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function game(save,{legacyBest,breakKey}={}){
 const failures=new Set();
 if(breakKey)failures.add(breakKey);
 const nodes=new Map(), listeners=new Map();
 class Elem{constructor(){this.style={};this.events={};const f=new Set();this.classList={add:k=>f.add(k),remove:k=>f.delete(k),contains:k=>f.has(k),toggle:(k,on)=>on?f.add(k):f.delete(k)};this.textContent='';this.children=[]}
 addEventListener(k,f){this.events[k]=f} append(...c){this.children.push(...c)} replaceChildren(...c){this.children=c} getContext(){return new Proxy({},{get:(_,k)=>k==='createRadialGradient'?()=>({addColorStop(){}}):()=>{}})}}
 const document={body:new Elem(),documentElement:new Elem(),getElementById(id){if(!nodes.has(id))nodes.set(id,new Elem());return nodes.get(id)},createElement(){return new Elem()},createTextNode(text){return{text}},querySelectorAll(){return[]},addEventListener(){}};
 const state=new Map(save===undefined?[]:[['io-save',save]]);
 if(legacyBest!==undefined)state.set('io-best',String(legacyBest));
 const ctx=vm.createContext({TextEncoder,document,innerWidth:390,innerHeight:844,window:{devicePixelRatio:2},navigator:{},localStorage:{getItem:k=>state.get(k),setItem:(k,v)=>{if(failures.has(k))throw Error('quota');state.set(k,v)}},getComputedStyle:()=>({getPropertyValue:()=>''}),setTimeout:()=>0,clearTimeout(){},setInterval(){},requestAnimationFrame(){},addEventListener(k,f){listeners.set(k,f)},Image:class{},MutationObserver:class{observe(){}}});
 vm.runInContext(source.replace(/\}\)\(\);\s*$/,'globalThis.game=(code)=>eval(code);})();'),ctx);
 return {eval:ctx.game,document,state,failures,listeners};
}
test('menu does not simulate; start and pause gate ticks',()=>{const g=game();assert.equal(g.eval('step();tk'),0);assert.equal(g.eval('start();step();tk'),1);assert.equal(g.eval('pause();step();tk'),1);assert.equal(g.eval('pause();step();tk'),2)});
test('revive retains team, creates one snake and charges once',()=>{const g=game();const s=g.eval('mode=3;start();me.team=1;die(me);coins=99;revive();revive();[me.team,me.alive,coins,snakes.filter(s=>!s.bot).length]');assert.deepEqual(Array.from(s),[1,true,49,1]);});
test('revival unavailable after completed round',()=>{const g=game();assert.equal(g.eval("start();me.fin='Финиш';die(me);coins=100;revive();playing"),false);assert.equal(g.eval('coins'),100)});
test('shop and progress load without crashing with incomplete saves',()=>{const g=game(JSON.stringify({c:9,k:2,o:[1],s:null,a:[true,true,1.4,'Проверка',3,2,2]}));assert.equal(g.eval('skin'),0);assert.equal(g.eval('mode'),3);assert.equal(g.eval('tr'),1.4);assert.equal(g.eval('st.hs.length'),0)});
test('leaderboard preserves player names as plain text',()=>{const g=game();g.eval("nm='Игрок <&>';start();me.m=1000;board()");const lb=g.document.getElementById('lb');assert.equal(lb.children[0].children[1].text,'Игрок <&>')});
test('five modes and three arenas still start and step',()=>{for(let m=0;m<5;m++)for(let a=0;a<3;a++){const g=game();const v=g.eval('mode='+m+';arena='+a+';start();step();[playing,me.alive,food.length,ports.length,lava.length]');assert.deepEqual(Array.from(v),[true,true,320,2,a===2?7:0]);}});
test('backup matches original checksum',()=>{const sha=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../backups/original-v1.html'))).digest('hex');assert.equal(sha,'2560b8ba50fa215a8a77a9f854f147f4a4ea84ab9403473d6f461b814f9d42c9')});
test('team result awards the player team only and reports ties',()=>{const g=game();const team=(x,y,n)=>g.eval('mode=3;start();me.team='+n+';me.m='+[x,y][n]+';coins=100;snakes=[me,{team:'+ (1-n) +',m:'+ [x,y][1-n]+',alive:true}];[teamEnd(),coins]');assert.deepEqual(Array.from(team(5,9,1)),['Победа команды! +50 монет',150]);assert.deepEqual(Array.from(team(9,9,0)),['Ничья',100]);assert.deepEqual(Array.from(team(4,9,0)),['Поражение команды',100]);});

test('versioned progress copy is local, strict, and commits the score and progress together',()=>{
 const old=game(undefined,{legacyBest:87});
 assert.equal(old.eval('best'),87);
 const exported=JSON.parse(old.eval('classicEnvelope(classicState())'));
 assert.deepEqual(Object.keys(exported).sort(),['format','save','version']);
 assert.equal(exported.version,1);assert.equal(exported.save.b,87);
 exported.save.c=123;exported.save.b=313;
 const text=JSON.stringify(exported);
 old.eval('replaceClassic('+JSON.stringify(text)+')');
 assert.equal(JSON.parse(old.state.get('io-save')).c,123);
 assert.equal(JSON.parse(old.state.get('io-save')).b,313);
 assert.equal(JSON.parse(old.state.get('io-classic-import-backup-v1')).save.b,87);
 const reopened=game(old.state.get('io-save'),{legacyBest:87});
 assert.equal(reopened.eval('best'),313);assert.equal(reopened.eval('coins'),123);
 const bad={...exported,format:'online/wallet'};
 assert.throws(()=>old.eval('replaceClassic('+JSON.stringify(JSON.stringify(bad))+')'),/invalid_classic_backup/);
 bad.format=exported.format;bad.save={...exported.save,c:-5};
 assert.throws(()=>old.eval('replaceClassic('+JSON.stringify(JSON.stringify(bad))+')'),/invalid_classic_backup/);
 assert.equal(JSON.parse(old.state.get('io-save')).c,123);
 assert.throws(()=>old.eval("replaceClassic('x'.repeat(25000))"),/invalid_classic_backup/);
});
test('refusing to reserve a backup leaves old progress untouched',()=>{
 const local=game(undefined,{breakKey:'io-classic-import-backup-v1',legacyBest:44});
 const source=local.eval('classicEnvelope(classicState())');
 const prior=local.state.get('io-save');
 assert.throws(()=>local.eval('replaceClassic('+JSON.stringify(source)+')'),/quota/);
 assert.equal(local.state.get('io-save'),prior);assert.equal(local.eval('best'),44);
});

test('a stale classic tab never overwrites newer browser progress on import or save',()=>{
 const local=game(undefined,{legacyBest:44});
 const source=local.eval('classicEnvelope(classicState())');
 const latest={...JSON.parse(local.state.get('io-save')),c:312,b:1000};
 local.state.set('io-save',JSON.stringify(latest));
 assert.throws(()=>local.eval('replaceClassic('+JSON.stringify(source)+')'),/classic_changed_elsewhere/);
 local.eval('coins=1;save()');
 assert.equal(JSON.parse(local.state.get('io-save')).b,1000);
 assert.equal(JSON.parse(local.state.get('io-save')).c,312);
 assert.equal(local.state.has('io-classic-import-backup-v1'),false);
});

test('a progress-key write failure leaves old data; the previous copy remains recoverable',()=>{
 const local=game(undefined,{legacyBest:44});
 const before=local.state.get('io-save');
 const incoming=JSON.parse(local.eval('classicEnvelope(classicState())'));
 incoming.save.b=800;
 local.failures.add('io-save');
 assert.throws(()=>local.eval('replaceClassic('+JSON.stringify(JSON.stringify(incoming))+')'),/quota/);
 assert.equal(local.state.get('io-save'),before);
 assert.equal(JSON.parse(local.state.get('io-classic-import-backup-v1')).save.b,44);
});

test('the latest classic copy intent wins regardless of file completion order',async()=>{
 const g=game(undefined,{legacyBest:44});
 const source=JSON.parse(g.eval('classicEnvelope(classicState())'));
 const priorRaw=g.state.get('io-save');
 const save=(c)=>JSON.stringify({...source,save:{...source.save,c}});
 const item=id=>g.document.getElementById('classic-'+id);
 const load=()=>{let resolve,reject;const wait=new Promise((yes,no)=>{resolve=yes;reject=no});
  const target={files:[{size:1024,text:()=>wait}],value:'selected'};
  const done=item('file').events.change({target});return {resolve,reject,done,target};};
 const old=load(), newer=load();
 assert.equal(old.target.value,'');
 newer.resolve(save(88));await newer.done;
 old.resolve(save(99));await old.done;
 assert.equal(item('text').value,save(88));
 assert.match(item('status').textContent,/88 монет/);
 const lateFailure=load();
 item('text').value=save(77);item('text').events.input();item('preview').events.click();
 lateFailure.reject(new Error('late'));await lateFailure.done;
 assert.equal(item('text').value,save(77));assert.match(item('status').textContent,/77 монет/);
 assert.equal(item('apply').disabled,false);
 assert.equal(g.state.get('io-save'),priorRaw);
});

test('Classic directions combine arrows and WASD, and the latest pointer intent wins',()=>{
 const g=game(),cv=g.document.getElementById('c');g.eval('start()');
 const target={closest:()=>null}, fire=(type,code,extra={})=>g.listeners.get(type)({target,code,preventDefault(){},...extra});
 const angle=()=>g.eval('aim');
 fire('keydown','ArrowRight');assert.equal(angle(),0);
 fire('keydown','KeyD');fire('keyup','ArrowRight');
 fire('keydown','KeyW');assert.equal(angle(),-Math.PI/4);
 fire('keyup','KeyD');assert.equal(angle(),-Math.PI/2);
 cv.events.pointermove({clientX:0,clientY:422});assert.equal(angle(),Math.PI);
 fire('keyup','KeyW');assert.equal(angle(),Math.PI);
 fire('keydown','KeyA',{target:{closest:()=>({})}});assert.equal(angle(),Math.PI);
 fire('keydown','ArrowDown');assert.equal(angle(),Math.PI/2);
 fire('blur');assert.equal(g.eval('heldDirection.size'),0);
});

test('Classic touch boost and keyboard boost release independently and pause clears both',()=>{
 const g=game(),bt=g.document.getElementById('bt');g.eval('start()');
 const fire=(type,code,extra={})=>g.listeners.get(type)({target:{closest:()=>null},code,preventDefault(){},...extra});
 const boost=()=>g.eval('boost');
 fire('keydown','Space');assert.ok(boost());
 bt.events.pointerdown({pointerId:8,pointerType:'touch',preventDefault(){}});
 fire('keyup','Space');assert.ok(boost());
 fire('pointerup',null,{pointerId:9,type:'pointerup',button:0});assert.ok(boost());
 fire('keydown','Space');fire('pointercancel',null,{pointerId:8,type:'pointercancel'});assert.ok(boost());
 fire('keydown','KeyP');assert.equal(boost(),false);assert.equal(g.eval('paused'),true);
 fire('keydown','KeyP');assert.equal(boost(),false);assert.equal(g.eval('paused'),false);
 const cv=g.document.getElementById('c');
 cv.events.pointerdown({pointerId:1,pointerType:'mouse',button:0,clientX:200,clientY:200});assert.ok(boost());
 fire('pointermove',null,{pointerId:1,pointerType:'mouse',buttons:2,type:'pointermove'});assert.equal(boost(),false);
});
