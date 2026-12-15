import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const client=await readFile(new URL('./panel.js',import.meta.url),'utf8');
const markup=await readFile(new URL('./panel.html',import.meta.url),'utf8');
const code=client.slice(client.indexOf("const historyAction=el("),client.indexOf('function render() {'));
const path='/api/account/history';
function fixture({oldMarkup=false}={}){
 const nodes=new Map(),routeCalls=[],responses=[];
 const element=()=>({children:[],textContent:'',hidden:true,attributes:{},
  setAttribute(name,value){this.attributes[name]=value;},append(x){this.children.push(x);},
  replaceChildren(...rows){this.children=[...rows];},focus(){doc.activeElement=this;}});
 const doc={createElement:element,activeElement:null};
 const el=id=>{
  if(oldMarkup&&['history-refresh','history-new-status','history-filter-retry'].includes(id))return null;
  if(!nodes.has(id))nodes.set(id,element());
  return nodes.get(id);
 };
 let identityObserver,profileReads=0;
 const account={id:3,recentMatches:recent(20)};
 const ctx={
  el,document:doc,confirmation:null,revokeOwner:null,user:account,panelIdentity:{accountId:3},AbortController,setTimeout,clearTimeout,
  accountScope:p=>p?.id??null,matchDate:{format:n=>String(n)},
  observeRecoveryPanelIdentity(fn){identityObserver=fn;},
  async fetch(url,options){routeCalls.push(url);assert.equal(options.method,undefined);return await responses.shift();},
  refresh(){profileReads++;},paintProfileReadStatus(message){el('profile-read-status').textContent=message;}
 };
 const panel=runInNewContext(code+'\n({paintRecentHistory,retireHistoryRead})',ctx);
 function replace(next){ctx.user=next;panel.paintRecentHistory();}
 return {el,doc,routeCalls,responses,replace,account,profileReads:()=>profileReads,retire:panel.retireHistoryRead,
  newIdentity(next){ctx.panelIdentity={accountId:next?.id};identityObserver();replace(next);}};
}
const recent=(n,start=500)=>Array.from({length:n},(_,i)=>({
 time:start-i,arena:'ice',rank:1,players:2,score:i,coins:10
}));
const ok=(rows,nextCursor=null,id=3)=>({
 status:200,ok:true,headers:{get:()=>String(id)},json:async()=>({matches:rows,nextCursor})
});
const failed={status:503,ok:false};

test('a later applied row offers an explicit update while preserving expanded pages and focus',async()=>{
 const x=fixture();x.replace(x.account);
 const more=x.el('history-more'),refresh=x.el('history-refresh'),list=x.el('matches');
 assert.equal(x.el('history-title').textContent,'Последние матчи');
 assert.equal(refresh.hidden,true);
 x.responses.push(ok(recent(20),'older'),ok(recent(2,400)));
 await more.onclick();await more.onclick();
 assert.equal(x.el('history-title').textContent,'История матчей');
 assert.equal(list.children.length,22);assert.equal(more.hidden,true);
 const last=list.children[21];last.focus();
 const latest=recent(20,501);
 x.replace({...x.account,balance:110,recentMatches:latest});
 assert.equal(refresh.hidden,false);
 assert.match(x.el('history-new-status').textContent,/изменения/);
 assert.equal(list.children[21],last);assert.equal(x.doc.activeElement,last);
 assert.deepEqual(x.routeCalls,[path,path+'?before=older']);
 refresh.focus();
 x.responses.push(failed,ok(latest,'next'));
 await refresh.onclick();
 assert.equal(refresh.hidden,false);assert.equal(list.children[21],last);
 assert.equal(x.doc.activeElement,refresh);
 await refresh.onclick();
 assert.equal(refresh.hidden,true);assert.equal(x.el('history-new-status').textContent,'');
 assert.equal(list.children.length,20);
 assert.match(list.children[0].textContent,/^501/);
 assert.equal(x.doc.activeElement,x.el('history-title'));
 assert.deepEqual(x.routeCalls,[path,path+'?before=older',path,path]);
});

test('an update arriving during a requested refresh is not dismissed; late old-account rows stay out',async()=>{
 const x=fixture(),more=x.el('history-more'),refresh=x.el('history-refresh');
 x.replace(x.account);x.responses.push(ok(x.account.recentMatches));await more.onclick();
 const older=recent(20,600),newer=recent(20,601);
 x.replace({...x.account,recentMatches:older});
 const main=Promise.withResolvers();x.responses.push(main.promise);
 const running=refresh.onclick();
 x.replace({...x.account,recentMatches:newer});
 main.resolve(ok(older));await running;
 assert.equal(refresh.hidden,false);
 assert.match(x.el('matches').children[0].textContent,/^600/);
 const late=Promise.withResolvers();x.responses.push(late.promise);
 const after=refresh.onclick();
 x.newIdentity({id:9,recentMatches:recent(1,10)});
 late.resolve(ok(newer));await after;
 assert.equal(refresh.hidden,true);
 assert.equal(x.el('matches').children.length,1);
 assert.match(x.el('matches').children[0].textContent,/^10/);
 assert.equal(x.el('history-title').textContent,'Последние матчи');
});

test('same visible history with changing balance or absent compatible controls generates no refresh',async()=>{
 for(const oldMarkup of [false,true]){
  const x=fixture({oldMarkup});x.replace(x.account);
  x.responses.push(ok(x.account.recentMatches));await x.el('history-more').onclick();
  x.replace({...x.account,balance:161,recentMatches:x.account.recentMatches.map(e=>({...e,time:String(e.time)}))});
  if(!oldMarkup)assert.equal(x.el('history-refresh').hidden,true);
  assert.deepEqual(x.routeCalls,[path]);
 }
 assert.match(markup,/id="history-new-status" role="status" aria-live="polite"/);
 assert.match(markup,/id="history-refresh" aria-controls="matches" aria-describedby="history-new-status" hidden/);
});

test('arena filter reads first and later pages, keeping selector focus and ordinary history URLs',async()=>{
 const x=fixture();x.replace(x.account);
 const select=x.el('history-arena'), list=x.el('matches'), more=x.el('history-more');
 select.focus();select.value='night';
 x.responses.push(ok(recent(20).map(row=>({...row,arena:'night'})),'nightOlder'));
 await select.onchange();
 assert.deepEqual(x.routeCalls,[path+'?arena=night']);
 assert.match(list.children[0].textContent,/Ночной биом/);
 assert.equal(x.doc.activeElement,select);
 x.responses.push(ok(recent(2,200).map(row=>({...row,arena:'night'}))));
 await more.onclick();
 assert.equal(list.children.length,22);
 assert.equal(x.routeCalls.at(-1),path+'?arena=night&before=nightOlder');
 select.value='all'; x.responses.push(ok(recent(2),null));
 await select.onchange();
 assert.equal(x.routeCalls.at(-1),path);
 assert.match(list.children[0].textContent,/Лёд/);
});

test('filter switches are latest-only and inconsistent or failed pages keep the last confirmed selection',async()=>{
 const x=fixture();x.replace(x.account);
 const select=x.el('history-arena'), list=x.el('matches');
 select.value='night';const late=Promise.withResolvers();x.responses.push(late.promise);
 const older=select.onchange();
 select.value='ice';x.responses.push(ok([]));
 await select.onchange();
 assert.equal(select.value,'ice');assert.equal(list.children.length,0);
 assert.match(x.el('history-empty').textContent,/«Лёд»/);
 late.resolve(ok(recent(4).map(row=>({...row,arena:'night'}))));
 await older;
 assert.equal(select.value,'ice');assert.equal(list.children.length,0);
 select.value='night';x.responses.push(ok(recent(2)));
 await select.onchange();
 assert.equal(select.value,'ice');assert.equal(list.children.length,0);
 assert.match(x.el('history-status').textContent,/Не удалось/);
 const request=Promise.withResolvers();select.value='night';x.responses.push(request.promise);
 const opening=select.onchange();
 x.newIdentity({id:9,recentMatches:recent(1,10)});
 request.resolve(ok(recent(3).map(row=>({...row,arena:'night'}))));await opening;
 assert.equal(select.value,'all');assert.equal(list.children.length,1);
 assert.match(list.children[0].textContent,/^10/);
});

test('unchanged recent rows are not recreated by wallet polling',()=>{
 const x=fixture();x.replace(x.account);
 const list=x.el('matches'),row=list.children[0];row.focus();
 x.replace({...x.account,balance:161,recentMatches:recent(20)});
 assert.equal(list.children[0],row);assert.equal(x.doc.activeElement,row);
 assert.deepEqual(x.routeCalls,[]);
});

test('failed arena switch preserves the confirmed rows and offers explicit retry for just that arena',async()=>{
 const x=fixture();x.replace(x.account);
 const select=x.el('history-arena'), list=x.el('matches'), retry=x.el('history-filter-retry');
 select.value='night';select.focus();
 const prior=list.children[0];
 x.responses.push(failed);
 await select.onchange();
 assert.equal(select.value,'all');
 assert.equal(list.children[0],prior);
 assert.equal(retry.hidden,false);
 assert.match(retry.textContent,/Ночной биом/);
 assert.equal(x.doc.activeElement,select);
 assert.deepEqual(x.routeCalls,[path+'?arena=night']);
 const response=Promise.withResolvers();x.responses.push(response.promise);retry.focus();
 const pending=retry.onclick();
 assert.equal(retry.attributes['aria-disabled'],'true');
 await retry.onclick(); // Not a second concurrent read.
 assert.deepEqual(x.routeCalls,[path+'?arena=night',path+'?arena=night']);
 response.resolve(ok(recent(1).map(row=>({...row,arena:'night'}))));
 await pending;
 assert.equal(select.value,'night');
 assert.equal(retry.hidden,true);
 assert.match(list.children[0].textContent,/Ночной биом/);
 assert.equal(x.doc.activeElement,select);

 select.value='ice';x.responses.push(failed);await select.onchange();
 assert.equal(retry.hidden,false);
 x.newIdentity({id:9,recentMatches:recent(1,10)});
 assert.equal(retry.hidden,true);
 await retry.onclick();
 assert.equal(x.routeCalls.length,3);
});

test('incomplete history rows never replace or append to the confirmed page',async()=>{
 const x=fixture();x.replace(x.account);
 const list=x.el('matches'),more=x.el('history-more'),status=x.el('history-status');
 const first=recent(20),old=list.children[0];
 for(const invalid of [
  {...first[0],time:''},
  {...first[0],arena:'unknown'},
  {...first[0],rank:3,players:2},
  {...first[0],score:undefined},
  {...first[0],coins:null},
 ]){
  x.responses.push(ok([invalid],'wrong'));
  await more.onclick();
  assert.equal(list.children[0],old);
  assert.match(status.textContent,/Не удалось/);
 }
 x.responses.push(ok(first,'older'));await more.onclick();
 const valid=list.children[0];
 x.responses.push(ok([{...first[0],players:-1}],null));await more.onclick();
 assert.equal(list.children.length,20);
 assert.equal(list.children[0],valid);
 x.responses.push(ok([{...first[0],time:'200',rank:null,score:null,coins:0}],null));await more.onclick();
 assert.equal(x.routeCalls.at(-1),path+'?before=older');
 assert.equal(list.children.length,21);
 assert.match(list.children[20].textContent,/Место не сохранено/);
 assert.doesNotMatch(list.children[20].textContent,/undefined|null/);
});

test('parking history retains confirmed rows and the exact filter for explicit retry',async()=>{
 const x=fixture();x.replace(x.account);
 const select=x.el('history-arena'),list=x.el('matches'),retry=x.el('history-filter-retry');
 select.value='ice';x.responses.push(ok(recent(1,111)));await select.onchange();
 const original=list.children[0], late=Promise.withResolvers();
 select.value='night';x.responses.push(late.promise);const pending=select.onchange();
 x.retire();x.retire();
 assert.equal(select.value,'ice');assert.equal(list.children[0],original);
 assert.equal(retry.hidden,false);assert.equal(retry.attributes['aria-disabled'],'false');
 assert.match(retry.textContent,/Ночной биом/);
 const confirmed={...recent(1,333)[0],arena:'night'};
 x.responses.push(ok([confirmed]));await retry.onclick();
 late.resolve(ok([{...confirmed,time:777}]));await pending;
 assert.equal(select.value,'night');assert.match(list.children[0].textContent,/^333/);
 assert.equal(x.routeCalls.length,3);
});

test('a different confirmed owner or expired session immediately parks the previous profile display',async()=>{
 for(const reply of [ok(recent(1,111),null,9),{status:401,ok:false}]){
  const x=fixture();x.replace(x.account);
  const select=x.el('history-arena'),list=x.el('matches'),status=x.el('history-status');
  select.value='ice';x.responses.push(reply);await select.onchange();
  assert.equal(x.profileReads(),1);
  assert.equal(list.children.length,0);
  assert.equal(select.disabled,true);
  assert.match(status.textContent,/История скрыта/);
  assert.match(x.el('profile-read-status').textContent,/Данные профиля пока скрыты/);
  for(const id of ['profile','shop','history','account-settings'])assert.equal(x.el(id).hidden,true);
  x.replace(x.account);
  assert.equal(list.children.length,0,'unverified local change cannot repaint the previous projection');
  await select.onchange();assert.equal(x.routeCalls.length,1);
  x.newIdentity({id:9,recentMatches:recent(1,222)});
  assert.equal(select.disabled,false);
  assert.match(list.children[0].textContent,/^222/);
 }
});
