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
  if(oldMarkup&&['history-refresh','history-new-status'].includes(id))return null;
  if(!nodes.has(id))nodes.set(id,element());
  return nodes.get(id);
 };
 let identityObserver;
 const account={id:3,recentMatches:recent(20)};
 const ctx={
  el,document:doc,user:account,panelIdentity:{accountId:3},AbortController,setTimeout,clearTimeout,
  accountScope:p=>p?.id??null,matchDate:{format:n=>String(n)},
  observeRecoveryPanelIdentity(fn){identityObserver=fn;},
  async fetch(url,options){routeCalls.push(url);assert.equal(options.method,undefined);return await responses.shift();},
  refresh(){assert.fail('no profile request in this fixture');}
 };
 const panel=runInNewContext(code+'\n({paintRecentHistory})',ctx);
 function replace(next){ctx.user=next;panel.paintRecentHistory();}
 return {el,doc,routeCalls,responses,replace,account,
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
