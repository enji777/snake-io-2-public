import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('open profile refreshes after a separate game tab and ignores stale balance after logout',async t=>{
 const saved={document:globalThis.document,window:globalThis.window,location:globalThis.location,fetch:globalThis.fetch,setInterval:globalThis.setInterval};
 t.after(()=>Object.assign(globalThis,saved));
 const nodes=new Map();
 function element(){
  return {children:[],textContent:'',hidden:false,querySelector:element,
   append(...children){this.children.push(...children)},
   replaceChildren(){this.children=[]},addEventListener(){}};
 }
 const doc=new EventTarget();
 doc.body={classList:{toggle(name,on){assert.equal(name,'embedded');assert.equal(on,false);}}};
 doc.visibilityState='visible';
 doc.getElementById=id=>{
  if(!nodes.has(id))nodes.set(id,element());
  return nodes.get(id);
 };
 doc.createElement=element;
 globalThis.document=doc;globalThis.window=new EventTarget();
 globalThis.window.parent=globalThis.window;
 globalThis.window.postMessage=()=>assert.fail('standalone profile must not notify a parent');
 globalThis.location={search:'',origin:'http://local.invalid'};
 let balance=100, signedIn=true, held=null, holdNext=false, meCalls=0, failNext=false, partialNext=false, maintenance=false, periodic, recentMatches=[], pendingMatches=[];
 globalThis.setInterval=(callback,ms)=>{assert.equal(ms,5000);periodic=callback;};
 const response=(status,body)=>({ok:status<400,json:async()=>body});
 globalThis.fetch=async route=>{
  if(route.endsWith('/catalog'))return response(200,{items:[]});
  if(route.endsWith('/logout')){if(maintenance)return response(503,{error:'account_maintenance'});signedIn=false;return response(200,{ok:true});}
  assert.ok(route.endsWith('/me'),route);
  meCalls++;
  const snapshot=signedIn?response(200,{id:1,name:'Pilot',balance,inventory:[],recentMatches,pendingMatches}):response(401,{error:'login_required'});
  if(failNext){failNext=false;throw new Error('offline');}
  if(partialNext){partialNext=false;return response(200,{id:1,name:'Broken',balance:0});}
  if(holdNext){holdNext=false;return new Promise(resolve=>{held=()=>resolve(snapshot);});}
  return snapshot;
 };
 const source=await readFile(new URL('./panel.js',import.meta.url));
 await import('data:text/javascript;base64,'+source.toString('base64')+'#standalone');
 const idle=()=>new Promise(resolve=>setImmediate(resolve));
 const visibility=()=>doc.dispatchEvent(new Event('visibilitychange'));
 const balanceLabel=()=>nodes.get('balance').textContent;
 assert.equal(balanceLabel(),'Игровые монеты: 100');
 doc.visibilityState='hidden';visibility();
 balance=110;recentMatches=[{time:100,arena:'ice',rank:2,players:4,score:7,coins:10}];await idle();
 assert.equal(meCalls,1);assert.equal(balanceLabel(),'Игровые монеты: 100');
 pendingMatches=[{arena:'night',state:'aborted',reason:'server_restart',startedAt:200},{arena:'ice',state:'final',startedAt:300}];
 doc.visibilityState='visible';visibility();await idle();
 assert.equal(balanceLabel(),'Игровые монеты: 110');
 assert.equal(nodes.get('history-empty').hidden,true);
 assert.match(nodes.get('matches').children[0].textContent,/Лёд · Место 2 из 4 · Еда: 7 · \+10 монет/);
 assert.match(nodes.get('match-status-rows').children[0].textContent,/Матч прерван, награды нет/);
 assert.match(nodes.get('match-status-rows').children[1].textContent,/Награда обрабатывается/);
 assert.equal(nodes.get('match-status-panel').hidden,false);
 recentMatches=[{time:100,arena:'ice',rank:2,players:4,score:7,coins:0,reason:'daily_cap'}];
 balance=120;
 const pageshow=Object.assign(new Event('pageshow'),{persisted:true});
 window.dispatchEvent(pageshow);await idle();
 assert.equal(balanceLabel(),'Игровые монеты: 120');
 assert.match(nodes.get('matches').children[0].textContent,/Дневной лимит наград исчерпан/);
 assert.ok(!nodes.get('matches').children[0].textContent.includes('+0'));
 balance=130;periodic();await idle();
 assert.equal(balanceLabel(),'Игровые монеты: 130');
 balance=140;window.dispatchEvent(new Event('focus'));await idle();
 assert.equal(balanceLabel(),'Игровые монеты: 140');
 failNext=true;visibility();await idle();
 assert.equal(nodes.get('profile').hidden,false);
 partialNext=true;visibility();await idle();
 assert.equal(balanceLabel(),'Игровые монеты: 140');
 assert.equal(nodes.get('nick').textContent,'Pilot');
 assert.match(nodes.get('profile-read-status').textContent,/последние подтверждённые данные/);
 assert.equal(nodes.get('matches').children.length,1);
 maintenance=true;await nodes.get('logout').onclick();
 assert.equal(nodes.get('profile').hidden,false);
 assert.equal(balanceLabel(),'Игровые монеты: 140');
 assert.match(nodes.get('status').textContent,/Изменения профиля временно недоступны/);
 maintenance=false;
 holdNext=true;visibility();assert.ok(held);
 await nodes.get('logout').onclick();
 assert.equal(nodes.get('profile').hidden,true);
 assert.equal(nodes.get('history').hidden,true);
 assert.equal(nodes.get('matches').children.length,0);
 assert.equal(nodes.get('match-status-panel').hidden,true);
 assert.equal(nodes.get('match-status-rows').children.length,0);
 held();await idle();
 assert.equal(nodes.get('profile').hidden,true);
 assert.equal(nodes.get('status').textContent,'Ты вышел из аккаунта.');
});

test('embedded profile sends only a same-origin change signal and preserves purchase retry identity',async t=>{
 const saved=Object.fromEntries(['document','window','location','fetch','setInterval','FormData','sessionStorage'].map(key=>[key,globalThis[key]]));
 t.after(()=>Object.assign(globalThis,saved));
 const nodes=new Map(),messages=[],classes=new Set();
 function element(){
  return {children:[],textContent:'',hidden:false,listeners:{},dataset:{},attributes:new Map(),style:{setProperty(key,value){this[key]=value;}},
   open:false,showModal(){this.open=true;},close(){this.open=false;},focus(){doc.activeElement=this;},
   setAttribute(key,value){this.attributes.set(key,value);},
   querySelector(){return this.form??=element();},
   append(...children){this.children.push(...children);},
   replaceChildren(){this.children=[];},
   addEventListener(type,fn){this.listeners[type]=fn;},reset(){}};
 }
 const doc=new EventTarget();doc.visibilityState='visible';
 doc.body={classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}}};
 doc.getElementById=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 doc.createElement=element;
 globalThis.document=doc;globalThis.window=new EventTarget();
 globalThis.window.parent={postMessage:(data,targetOrigin)=>messages.push({data,targetOrigin})};
 globalThis.location={search:'?embed=1',origin:'http://local.invalid'};
 let tick;globalThis.setInterval=(callback,ms)=>{assert.equal(ms,5000);tick=callback;};
 globalThis.FormData=class{constructor(form){this.values=form.values;}entries(){return Object.entries(this.values);}};
 const storage=new Map();
 globalThis.sessionStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
 const account={id:1,name:'Private_Pilot',balance:100,inventory:[],equipped:null,recentMatches:[]};
 let signedIn=false,buyAttempts=0,price=60,gate=false,expireOn='',meCalls=0;
 const purchaseIds=[];
 const response=(status,body)=>({status,ok:status<400,json:async()=>body});
 const gateReply=()=>response(401,{error:'staging_access_required'});
 const profile=()=>({...account,inventory:[...account.inventory]});
 globalThis.fetch=async(route,options)=>{
  if(route.endsWith('/catalog'))return response(200,{items:[{id:'mint',name:'Мята',price,color:'#55f3a5'}]});
  if(route.endsWith('/register')){signedIn=true;return response(201,profile());}
  if(route.endsWith('/logout')){signedIn=false;return response(200,{ok:true});}
  if(route.endsWith('/buy')){
   const data=JSON.parse(options.body);purchaseIds.push(data.requestId);buyAttempts++;
   assert.equal(data.expectedAccount,account.id);
   assert.ok(Number.isInteger(data.expectedPrice));
   if(expireOn==='buy-denied'){expireOn='';gate=true;return gateReply();}
   if(expireOn==='buy-lost'){expireOn='';gate=true;throw new Error('lost response');}
   if(data.expectedPrice!==price)return response(409,{error:'price_changed'});
   if(buyAttempts===7){account.id=3;account.name='Switched_Pilot';return response(409,{error:'purchase_account_changed'});}
   if(buyAttempts===1||buyAttempts===3||buyAttempts===4)throw new Error('lost response');
   account.balance=100-price;account.inventory=['mint'];return response(200,{...profile(),applied:buyAttempts===6});
  }
  if(route.endsWith('/equip')){account.equipped=JSON.parse(options.body).itemId;return response(200,profile());}
  assert.ok(route.endsWith('/me'),route);
  meCalls++;
  if(expireOn==='preflight'){expireOn='';gate=true;}
  if(gate)return gateReply();
  const result=signedIn?response(200,profile()):response(401,{error:'login_required'});

  return result;
 };
 const source=await readFile(new URL('./panel.js',import.meta.url));
 const reload=async label=>{
  // A prior document must not keep receiving focus events after navigation.
  globalThis.window=new EventTarget();
  globalThis.window.parent={postMessage:(data,targetOrigin)=>messages.push({data,targetOrigin})};
  await import('data:text/javascript;base64,'+source.toString('base64')+'#'+label);
 };
 await reload('embedded');
 const idle=()=>new Promise(resolve=>setImmediate(resolve));
 const signal={data:{type:'snake-account-changed'},targetOrigin:'http://local.invalid'};
 assert.equal(classes.has('embedded'),true);
 assert.deepEqual(messages,[signal]);
 assert.equal(nodes.get('profile').hidden,true);
 const form=nodes.get('auth').querySelector('form');
 form.values={username:'Private_Pilot',password:'private-test-passphrase'};
 form.listeners.submit({target:form,submitter:{value:'register'},preventDefault(){}});
 await idle();
 assert.equal(nodes.get('profile').hidden,false);assert.equal(messages.length,2);
 const steadyShop=nodes.get('items').children[0];
 tick();await idle();assert.equal(messages.length,2,'unchanged frame polling is silent');
 assert.equal(nodes.get('items').children[0],steadyShop,'unchanged profile retains the exact shop row');
 account.pendingMatches=[{arena:'ice',state:'final',startedAt:400}];
 tick();await idle();
 assert.match(nodes.get('match-status-rows').children[0].textContent,/Награда обрабатывается/);
 assert.equal(messages.length,2,'history-only updates still paint but need no parent read');
 account.pendingMatches=[{arena:'ice',state:'final',startedAt:400,payoutDelayed:true,payoutBlocked:true}];
 tick();await idle();
 assert.match(nodes.get('match-status-rows').children[0].textContent,/Награда на проверке, монеты пока не начислены/);
 assert.doesNotMatch(nodes.get('match-status-rows').children[0].textContent,/повторит попытку/);
 assert.equal(messages.length,2,'review-only changes do not imply a wallet change');

 const sample=nodes.get('items').children[0].children[0].children[1];
 assert.equal(sample.style['--swatch'],'#55f3a5');
 assert.deepEqual(sample.children.map(x=>[x.dataset.arena,x.textContent]),[['night','Ночь'],['ice','Лёд']]);
 const buy=()=>nodes.get('items').children[0].children[1];
 const accept=()=>nodes.get('shop-accept').onclick();
 buy().onclick();
 assert.equal(nodes.get('shop-confirm').open,true);
 assert.match(nodes.get('shop-confirm-copy').textContent,/Мята.*60 игровых монет/);
 assert.equal(doc.activeElement,nodes.get('shop-cancel'));
 nodes.get('shop-cancel').onclick();
 assert.equal(doc.activeElement,buy());
 assert.equal(purchaseIds.length,0);assert.equal(storage.size,0);
 buy().onclick();await accept();
 assert.equal(messages.length,2,'a failed mutation must not emit a successful state change');
 assert.match(nodes.get('status').textContent,/Покупка не подтверждена/);
 assert.deepEqual(JSON.parse(storage.values().next().value),{owner:1,entries:[['mint',60,purchaseIds[0]]]});
 // Reloading the module simulates a new profile document with the same tab storage.
 await import('data:text/javascript;base64,'+source.toString('base64')+'#embedded-reload');
 assert.equal(messages.length,3);
 buy().onclick();await accept();
 assert.equal(purchaseIds.length,2);assert.equal(purchaseIds[0],purchaseIds[1]);
 assert.match(purchaseIds[0],/^[a-f0-9-]{36}$/);
 assert.equal(storage.size,0);
 assert.equal(messages.length,4);assert.equal(nodes.get('balance').textContent,'Игровые монеты: 40');
 await buy().onclick();
 assert.equal(nodes.get('equipped').textContent,'Текущий облик: Мята');assert.equal(messages.length,5);
 // An auth change while a dialog is open must block submission and discard account A's pending ID.
 account.balance=100;account.inventory=[];account.equipped=null;
 await reload('embedded-account-switch');
 buy().onclick();await accept();
 assert.deepEqual(JSON.parse(storage.values().next().value),{owner:1,entries:[['mint',60,purchaseIds[2]]]});
 buy().onclick();
 account.id=2;account.name='Other_Pilot';
 await accept();
 assert.equal(purchaseIds.length,3);
 assert.equal(nodes.get('nick').textContent,'Other_Pilot');
 assert.match(nodes.get('status').textContent,/Аккаунт сменился/);
 assert.equal(storage.size,0);
 buy().onclick();await accept();
 assert.notEqual(purchaseIds[2],purchaseIds[3]);
 assert.deepEqual(JSON.parse(storage.values().next().value),{owner:2,entries:[['mint',60,purchaseIds[3]]]});
 price=65; // The catalog has changed on the server while the quote remains 60 on screen.
 buy().onclick();await accept();
 assert.equal(purchaseIds[4],purchaseIds[3],'same quoted price retries the original ID');
 assert.equal(storage.size,0);
 assert.match(nodes.get('status').textContent,/Цена изменилась/);
 assert.equal(buy().textContent,'Купить · 65');
 buy().onclick();
 assert.match(nodes.get('shop-confirm-copy').textContent,/65 игровых монет/);
 await accept();
 assert.notEqual(purchaseIds[5],purchaseIds[4]);
 assert.equal(nodes.get('balance').textContent,'Игровые монеты: 35');
 account.balance=100;account.inventory=[];account.equipped=null;
 await reload('embedded-post-race');
 buy().onclick();await accept();await idle();
 assert.match(nodes.get('status').textContent,/Аккаунт сменился/);
 assert.equal(nodes.get('nick').textContent,'Switched_Pilot');
 assert.equal(nodes.get('balance').textContent,'Игровые монеты: 100');
 assert.equal(storage.size,0);

 const verifyGateReads=async()=>{
  gate=false;window.dispatchEvent(new Event('focus'));await idle();
  assert.equal(nodes.get('profile-access-link').hidden,true);
  assert.equal(nodes.get('profile').hidden,false);
 };
 buy().onclick();
 expireOn='preflight';await accept();
 assert.equal(purchaseIds.length,7,'failed profile preflight never starts a purchase');
 assert.equal(nodes.get('profile-access-link').hidden,false);
 assert.match(nodes.get('status').textContent,/код доступа/);
 for(const id of ['profile','shop','history','account-settings','auth'])assert.equal(nodes.get(id).hidden,true);
 await verifyGateReads();
 buy().onclick();
 const beforeDenied=meCalls;
 expireOn='buy-denied';await accept();
 assert.equal(purchaseIds.length,8);
 assert.equal(meCalls,beforeDenied+1,'definitive gate denial needs no reconciliation read');
 assert.equal(nodes.get('profile-access-link').hidden,false);
 assert.doesNotMatch(nodes.get('status').textContent,/подтвердить покупку/);
 buy().onclick();assert.equal(nodes.get('shop-confirm').open,false);
 assert.equal(nodes.get('balance').textContent,'Игровые монеты: 100');
 await verifyGateReads();
 buy().onclick();
 const beforeLost=meCalls;
 expireOn='buy-lost';await accept();
 assert.equal(purchaseIds.length,9);assert.equal(purchaseIds[8],purchaseIds[7]);
 assert.equal(meCalls,beforeLost+2,'uncertain write checks once before showing the gate');
 assert.equal(nodes.get('profile-access-link').hidden,false);
 assert.match(nodes.get('status').textContent,/Не удалось подтвердить покупку.*проверь баланс/);
 buy().onclick();
 assert.equal(nodes.get('shop-confirm').open,false);
 assert.match(nodes.get('status').textContent,/Не удалось подтвердить покупку.*проверь баланс/);
 assert.equal(nodes.get('balance').textContent,'Игровые монеты: 100');
 await verifyGateReads();
 buy().onclick();await accept();
 assert.equal(purchaseIds.length,10);assert.equal(purchaseIds[9],purchaseIds[7]);
 assert.equal(nodes.get('balance').textContent,'Игровые монеты: 35');
 await nodes.get('logout').onclick();
 assert.equal(storage.size,0);
 assert.equal(nodes.get('profile').hidden,true);
 const sound={data:{type:'snake-skin-purchased'},targetOrigin:'http://local.invalid'};
 const sounds=messages.filter(message=>message.data.type==='snake-skin-purchased');
 assert.deepEqual(sounds,[sound],'only a newly applied purchase can make a sound, never a recovered replay');
 const boundary={...signal,data:{...signal.data,scopeChanged:true}};
 assert.ok(messages.some(message=>message.data.scopeChanged===true),'confirmed identity boundaries invalidate the outer shell');
 for(const message of messages)assert.deepEqual(message,
  message.data.type===sound.data.type?sound:message.data.scopeChanged===true?boundary:signal,
  'notifications contain no account, cookie or balance data');
});


test('all-device logout is explicit opt-in, fetches proof after confirm and reports server outcome',async t=>{
 const keys=['document','window','location','fetch','setInterval','sessionStorage'];
 const saved=Object.fromEntries(keys.map(key=>[key,globalThis[key]]));
 t.after(()=>Object.assign(globalThis,saved));
 const source=await readFile(new URL('./panel.js',import.meta.url));
 const moduleURL='data:text/javascript;base64,'+source.toString('base64');
 const proof='a'.repeat(64);
 const testPanel=async (enabled,scenario)=>{
   const nodes=new Map();
   const doc=new EventTarget();
   function element(){
    return {children:[],textContent:'',hidden:true,open:false,listeners:{},
      showModal(){this.open=true;},close(){this.open=false;},
      focus(){doc.activeElement=this;},querySelector(){return this.input??=element();},
      addEventListener(type,listener){this.listeners[type]=listener;},
      append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];}};
   }
   const el=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
   doc.body={classList:{toggle(){}}};doc.visibilityState='visible';
   doc.documentElement={hasAttribute:key=>{assert.equal(key,'data-session-revocation-ui');return enabled;}};
   doc.getElementById=el;doc.createElement=element;
   globalThis.document=doc;globalThis.window=new EventTarget();window.parent=window;
   globalThis.location={search:'?embed=1&logout-all=1',origin:'http://local.invalid'};
   globalThis.setInterval=()=>{};
   globalThis.sessionStorage={getItem:()=>null,setItem:(_,value)=>assert.ok(!value.includes(proof)),removeItem(){}};
   const calls=[];
   const res=(status,body)=>({status,ok:status<400,json:async()=>body});
   let account=42;
   globalThis.fetch=async (path,options)=>{
    const endpoint=path.split('/').at(-1);calls.push(endpoint);
    if(endpoint==='catalog')return res(200,{items:[]});
    if(endpoint==='me')return account===null?res(401,{error:'login_required'}):
      res(200,{id:account,name:'Pilot_'+account,balance:100,inventory:[]});
    if(endpoint==='session-csrf'){
     assert.equal(options.cache,'no-store');assert.equal(options.credentials,'same-origin');
     assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);
     if(scenario==='absent')return res(404,{error:'route_not_found'});
     if(scenario==='switched')account=43;
     return res(200,{csrfToken:proof});
    }
    assert.equal(endpoint,'logout-all');assert.equal(options.method,'POST');
    assert.deepEqual(options.headers,{'Content-Type':'application/json','X-CSRF-Token':proof});
    assert.equal(options.body,'{}');
    if(scenario==='csrf_rejected')return res(403,{error:'csrf_rejected'});
    account=null;
    if(scenario==='lost')throw new Error('network');
    return res(200,{ok:true});
   };
   await import(moduleURL+'#'+scenario);
   return {doc,el,calls};
 };
 const off=await testPanel(false,'off');
 assert.equal(off.el('session-revoke').hidden,true);
 assert.equal(off.el('session-revoke').onclick,undefined);
 assert.deepEqual(off.calls,['catalog','me']);
 for(const scenario of ['success','absent','switched','csrf_rejected','lost']){
  const {doc,el,calls}=await testPanel(true,scenario);
  const trigger=el('session-revoke'),dialog=el('session-revoke-confirm');
  assert.equal(trigger.hidden,false);
  trigger.onclick();assert.equal(dialog.open,true);assert.equal(doc.activeElement,el('session-revoke-cancel'));
  dialog.listeners.keydown({key:'Escape',preventDefault(){this.defaultPrevented=true;}});
  assert.equal(dialog.open,false);assert.equal(doc.activeElement,trigger);
  assert.deepEqual(calls,['catalog','me']);
  trigger.onclick();await el('session-revoke-accept').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  if(scenario==='success'){
   assert.deepEqual(calls,['catalog','me','session-csrf','me','logout-all']);
   assert.match(el('status').textContent,/вышел из аккаунта на всех устройствах/);
   assert.equal(el('auth').hidden,false);assert.equal(doc.activeElement,el('auth').input);
  }else if(scenario==='absent'){
   assert.deepEqual(calls,['catalog','me','session-csrf']);
   assert.match(el('status').textContent,/здесь недоступен/);
   assert.equal(trigger.hidden,true);assert.equal(doc.activeElement,el('logout'));
  }else if(scenario==='switched'){
   assert.deepEqual(calls,['catalog','me','session-csrf','me']);
   assert.match(el('status').textContent,/Аккаунт сменился/);
   assert.equal(el('nick').textContent,'Pilot_43');
  }else if(scenario==='csrf_rejected'){
   assert.equal(calls.filter(endpoint=>endpoint==='logout-all').length,1);
   assert.match(el('status').textContent,/Сеанс изменился/);assert.equal(el('auth').hidden,true);
  }else{
   assert.equal(calls.filter(endpoint=>endpoint==='logout-all').length,1);
   assert.match(el('status').textContent,/Не удалось подтвердить/);assert.equal(el('auth').hidden,false);
   assert.equal(doc.activeElement,el('auth').input);
  }
 }
});

test('credential panels prohibit native form navigation',async()=>{
 const source=await readFile(new URL('./panel.html',import.meta.url),'utf8');
 const exporter=await readFile(new URL('./account-export-panel.html',import.meta.url),'utf8');
 const forms=[...source.matchAll(/<form\b[^>]*>/g),...exporter.matchAll(/<form\b[^>]*>/g)];
 assert.equal(forms.length,4);
 for(const form of forms)assert.match(form[0],/\bmethod="dialog"/);
 assert.match(source,/<noscript>.*JavaScript.*<\/noscript>/);
});
