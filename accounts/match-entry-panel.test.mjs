import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source=(await readFile(new URL('./panel.js',import.meta.url))).toString('base64');
const markup=await readFile(new URL('./panel.html',import.meta.url),'utf8');
const origin='http://local.invalid';
const account={id:3,name:'Pilot',balance:100,inventory:[],recentMatches:[],pendingMatches:[]};
const visibleStatus=[
 {startedAt:200,state:'aborted',arena:'ice',reason:'server_restart'},
 {startedAt:300,state:'final',arena:'night',rank:1,players:2,score:10}
];
const nonvisibleStatus=[
 {startedAt:200,state:'applied',arena:'ice'},
 {startedAt:null,state:'final',arena:'ice'}
];
let frameCounter=0;
function fixture(t,{search='?embed=1&view=matches',standalone=false,foreign=false,
 oldMarkup='',profile=account,delay=false,initialError=false}={}){
 const keys=['document','window','location','fetch','setInterval','FormData'];
 const saved=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
 t.after(()=>Object.assign(globalThis,saved));
 const doc=new EventTarget(),parentDoc=new EventTarget(),win=new EventTarget(),nodes=new Map();
 const actions=[],routes=[];
 const frame={id:'frame'};
 let tick, failure=initialError;
 const meCalled=Promise.withResolvers(),meReady=Promise.withResolvers();
 function node(id){
  const n={id,hidden:false,textContent:'',children:[],listeners:new Map(),
   classList:{toggle(){}},addEventListener(key,fn){this.listeners.set(key,fn);},
   querySelector(){return this.form??=node('form');},reset(){},setAttribute(){},
   getAttribute(attr){return attr==='tabindex'&&(id==='history-title'||(id==='match-status-title'&&oldMarkup!=='unfocusable'))?'-1':null;},
   append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
   focus(options){actions.push({kind:'focus',id,options});doc.activeElement=this;doc.dispatchEvent(new Event('focusin'));},
   scrollIntoView(options){actions.push({kind:'scroll',id,options});}
  };
  return n;
 }
 const get=id=>{
  if(oldMarkup==='absent'&&id.startsWith('match-status-'))return null;
  if(oldMarkup==='no-heading'&&id==='match-status-title')return null;
  if(!nodes.has(id))nodes.set(id,node(id));
  return nodes.get(id);
 };
 doc.body=node('body');doc.activeElement=doc.body;
 doc.getElementById=get;doc.createElement=()=>node('row');doc.visibilityState='visible';
 win.frameElement=frame;
 win.parent=standalone?win:{document:parentDoc,location:{origin:foreign?'https://foreign.invalid':origin},postMessage(){}};
 globalThis.document=doc;globalThis.window=win;globalThis.location={search,origin};
 globalThis.setInterval=fn=>{tick=fn;};
 globalThis.FormData=class{entries(){return [];}};
 const response=(status,body)=>({ok:status<400,json:async()=>body});
 globalThis.fetch=async route=>{
  routes.push(route);
  if(route==='/api/account/catalog')return response(200,{items:[]});
  if(route==='/api/account/login'){profile=account;return response(200,profile);}
  assert.equal(route,'/api/account/me');
  if(delay&&routes.filter(route=>route==='/api/account/me').length===1){meCalled.resolve();await meReady.promise;}
  if(failure){failure=false;throw new Error('offline');}
  return profile?response(200,profile):response(401,{error:'login_required'});
 };
 const load=()=>import('data:text/javascript;base64,'+source+'#match-entry-'+ ++frameCounter);
 const idle=()=>new Promise(resolve=>setImmediate(resolve));
 return {actions,routes,doc,win,frame,parentDoc,get,load,meCalled,meReady,
  setProfile(p){profile=p;},
  async poll(){tick();await idle();},
  async signIn(){const form=get('auth').querySelector('form');form.listeners.get('submit')({preventDefault(){},target:form,submitter:{value:'login'}});await idle();}
 };
}
function expected(id){return [{kind:'focus',id,options:{preventScroll:true}},{kind:'scroll',id,options:{block:'start',behavior:'instant'}}];}

test('match link focuses rendered pending status once and polls leave later focus untouched',async t=>{
 const x=fixture(t,{profile:{...account,pendingMatches:visibleStatus}});
 await x.load();
 assert.equal(x.get('match-status-panel').hidden,false);
 assert.equal(x.get('match-status-rows').children.length,2);
 assert.deepEqual(x.actions,expected('match-status-title'));
 x.get('logout').focus();x.actions.length=0;
 x.setProfile({...account,pendingMatches:[]});await x.poll();
 assert.equal(x.get('match-status-panel').hidden,true);
 assert.equal(x.doc.activeElement,x.get('logout'));assert.deepEqual(x.actions,[]);
 assert.deepEqual(x.routes,['/api/account/catalog','/api/account/me','/api/account/me']);
 assert.match(markup,/id="match-status-title" tabindex="-1"/);
});

test('match link falls back to history for no visible rows or an older status target',async t=>{
 for(const [oldMarkup,pendingMatches] of [['',nonvisibleStatus],['no-heading',visibleStatus],['unfocusable',visibleStatus],['absent',visibleStatus]]){
  await t.test(oldMarkup||'unrecognized rows',async t=>{
   const x=fixture(t,{oldMarkup,profile:{...account,pendingMatches}});
   await x.load();
   assert.deepEqual(x.actions,expected('history-title'));
   assert.deepEqual(x.routes,['/api/account/catalog','/api/account/me']);
  });
 }
});

test('normal profile, top-level and cross-origin frames never get match-intent focus',async t=>{
 for(const [name,opts] of [['normal',{search:'?embed=1'}],['standalone',{standalone:true}],['foreign',{foreign:true}]]){
  await t.test(name,async t=>{
   const x=fixture(t,opts);await x.load();assert.deepEqual(x.actions,[]);
  });
 }
});

test('a later sign-in or refresh after initial signed-out or failed read does not steal focus',async t=>{
 await t.test('signed out',async t=>{
  const x=fixture(t,{profile:null});
  await x.load();assert.equal(x.get('auth').hidden,false);
  await x.signIn();assert.equal(x.get('auth').hidden,true);
  assert.deepEqual(x.actions,[]);
 });
 await t.test('transient error',async t=>{
  const x=fixture(t,{initialError:true});
  await x.load();
  x.doc.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.get('auth').hidden,true);
  assert.deepEqual(x.actions,[]);
 });
});

test('focus already used while awaiting initial session is never redirected; a fresh iframe gets a new intent',async t=>{
 await t.test('child focus left for body',async t=>{
  const x=fixture(t,{delay:true});const loaded=x.load();await x.meCalled.promise;
  x.get('auth-input').focus();
  x.doc.activeElement=x.doc.body;
  x.actions.length=0;x.meReady.resolve();await loaded;assert.deepEqual(x.actions,[]);
 });
 await t.test('parent sibling focus',async t=>{
  const x=fixture(t,{delay:true});const loaded=x.load();await x.meCalled.promise;
  class FocusEvent extends Event{get target(){return {id:'another-control'};}}
  x.parentDoc.dispatchEvent(new FocusEvent('focusin'));
  x.meReady.resolve();await loaded;assert.deepEqual(x.actions,[]);
 });
 await t.test('fresh iframe',async t=>{
  const x=fixture(t);await x.load();assert.deepEqual(x.actions,expected('history-title'));
 });
});

test('ambient focus and visibility events coalesce during only the linked initial profile read',async t=>{
 const x=fixture(t,{delay:true});const loaded=x.load();await x.meCalled.promise;
 const lifecycle=()=>{
  x.win.dispatchEvent(new Event('focus'));
  x.doc.dispatchEvent(new Event('visibilitychange'));
  x.win.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
 };
 lifecycle();
 assert.deepEqual(x.routes,['/api/account/catalog','/api/account/me']);
 x.meReady.resolve();await loaded;
 assert.deepEqual(x.actions,expected('history-title'));
 x.actions.length=0;lifecycle();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(x.routes,['/api/account/catalog','/api/account/me','/api/account/me','/api/account/me','/api/account/me']);
 assert.deepEqual(x.actions,[]);
});

test('embedded skin shop opens at cosmetics once, only for a confirmed signed-in player',async t=>{
 await t.test('confirmed profile',async t=>{
  const x=fixture(t,{search:'?embed=1&view=shop'});await x.load();
  assert.deepEqual(x.actions,expected('shop-title'));
  x.actions.length=0;await x.poll();assert.deepEqual(x.actions,[]);
 });
 await t.test('guest is not focused on a hidden shop',async t=>{
  const x=fixture(t,{search:'?embed=1&view=shop',profile:null});await x.load();
  assert.equal(x.get('auth').hidden,false);assert.deepEqual(x.actions,[]);
 });
 await t.test('slow read must not steal focus',async t=>{
  const x=fixture(t,{search:'?embed=1&view=shop',delay:true});
  const loaded=x.load();await x.meCalled.promise;
  x.get('logout').focus();x.actions.length=0;
  x.meReady.resolve();await loaded;assert.deepEqual(x.actions,[]);
 });
});
