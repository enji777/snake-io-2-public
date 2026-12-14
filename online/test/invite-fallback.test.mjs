import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('const roundRu='),source.indexOf('function paintRoundDeadline('))+
 source.slice(source.indexOf("const shareButton=$('share')"),source.indexOf('void recoverAfterReload();'));

function harness(clipboard,{mixedOldDocument=false, timers=null, share}={}){
 const fields=new Map(),reports=[],doc={activeElement:null,hidden:false};
 for(const id of ['share','native-share','invite-fallback','invite-link','dismiss-invite','invite-status','invite-fallback-help']){
  if(mixedOldDocument&&id!=='share')continue;
  const attributes=new Map();
  const element={textContent:id==='share'?'Скопировать ссылку':'',hidden:id==='invite-fallback',value:'',calls:0,attributes,
   setAttribute(key,val){attributes.set(key,val);},focus(){doc.activeElement=this;},
   select(){this.calls++;},addEventListener(key,fn){this[key]=fn;}};
  fields.set(id,element);
 }
 const get=id=>fields.get(id)??null;
 if(get('invite-fallback'))get('invite-fallback').contains=el=>Boolean(el)&&
  (el===get('invite-link')||el===get('dismiss-invite'));
 const c={session:{room:'ABC234'},snapshot:null,$:get,navigator:{clipboard,share},document:doc,
  setTimeout:timers?.set??setTimeout,clearTimeout:timers?.clear??clearTimeout,
  location:{href:'https://example.test/online/?source=ignored#private'},URL,state:text=>reports.push(text)};
 doc.activeElement=get('share');
 runInNewContext(code,c);
 return {c,get,doc,reports};
}

test('direct share copies only the real room link and shows no fallback on success',async()=>{
 const writes=[];
 const queue=new Map();
 const {get,reports}=harness({async writeText(link){writes.push(link);}},
  {timers:{set:(fn,delay)=>{queue.set(delay,fn);return delay;},clear:id=>queue.delete(id)}});
 await get('share').onclick();
 assert.deepEqual(writes,['https://example.test/online/?room=ABC234']);
 assert.equal(get('invite-fallback').hidden,true);
 assert.deepEqual(reports,[]);
 assert.equal(get('invite-status').textContent,'Ссылка скопирована.');
 assert.equal(get('share').textContent,'Скопировано');
 queue.get(4000)();
 assert.equal(get('share').textContent,'Скопировать ссылку');
});

test('clipboard denial offers an already selected manual link; Escape or close clears it',async()=>{
 const {get,doc,reports}=harness({async writeText(){throw Error('not_allowed');}});
 const share=get('share'),panel=get('invite-fallback'),input=get('invite-link');
 await share.onclick();
 assert.equal(panel.hidden,false);assert.equal(doc.activeElement,input);assert.equal(input.calls,1);
 assert.equal(share.attributes.get('aria-expanded'),'true');
 assert.equal(input.value,'https://example.test/online/?room=ABC234');
 let prevented=0;panel.keydown({key:'Escape',preventDefault(){prevented++;}});
 assert.equal(prevented,1);assert.equal(panel.hidden,true);assert.equal(doc.activeElement,share);
 assert.equal(share.attributes.get('aria-expanded'),'false');assert.equal(input.value,'');
 await share.onclick();get('dismiss-invite').onclick();
 assert.equal(panel.hidden,true);assert.equal(input.value,'');assert.equal(doc.activeElement,share);
 assert.deepEqual(reports,[]);
});

test('a late rejection cannot expose the link of a previous room or a parked page',async()=>{
 let decline;
 const {c,get,doc}=harness({writeText(){return new Promise((_,no)=>{decline=no;});}});
 const pending=get('share').onclick();
 c.session={room:'ABC238'};c.resetInviteFallback();
 decline(Error('not_allowed'));await pending;
 assert.equal(get('invite-fallback').hidden,true);assert.equal(get('invite-link').value,'');
 const hidden=get('share').onclick();doc.hidden=true;
 decline(Error('not_allowed'));await hidden;
 assert.equal(get('invite-fallback').hidden,true);
});

test('quick and wide rooms do not offer invites; missing old markup keeps the code fallback',async()=>{
 const owners=harness(undefined);
 for(const seat of [{room:'ABC234',quick:true},{room:'ABC234',wideTraining:true},null]){
  owners.c.session=seat;await owners.get('share').onclick();
 }
 assert.deepEqual(owners.reports,[]);
 assert.equal(owners.get('invite-fallback').hidden,true);
 const old=harness(undefined,{mixedOldDocument:true});
 await old.get('share').onclick();
 assert.deepEqual(old.reports,['Передай другу код комнаты: ABC234']);
});


test('a clipboard operation past the deadline leaves the manual link selected even if copy later succeeds',async()=>{
 const queue=new Map();
 let complete;
 const {get,doc}=harness({writeText(){return new Promise(resolve=>{complete=resolve;});}},
  {timers:{set:(fn,delay)=>{queue.set(delay,fn);return delay;},clear:id=>queue.delete(id)}});
 const clicking=get('share').onclick();
 queue.get(1500)();await clicking;
 const input=get('invite-link');
 assert.equal(doc.activeElement,input);assert.equal(input.calls,1);
 complete();await Promise.resolve();
 assert.equal(get('invite-fallback').hidden,false);
 assert.equal(get('invite-status').textContent,'');
});


test('successful retry clears manual fallback without stealing focus or cancelling a native share',async()=>{
 let fail=true,finish,calls=0;
 const {get,doc}=harness({async writeText(){if(fail)throw Error('not_allowed');}},
  {share(){calls++;return new Promise(resolve=>{finish=resolve;});}});
 await get('share').onclick();
 assert.equal(get('invite-fallback').hidden,false);
 const native=get('native-share').onclick();
 const unrelated={};doc.activeElement=unrelated;fail=false;
 await get('share').onclick();
 assert.equal(get('invite-fallback').hidden,true);
 assert.equal(get('invite-link').value,'');
 assert.equal(get('share').attributes.get('aria-expanded'),'false');
 assert.equal(doc.activeElement,unrelated);
 await get('native-share').onclick();
 assert.equal(calls,1);
 finish();await native;
});

test('an open invite keeps the same link and explains when the current room accepts a new player',async()=>{
 const {c,get}=harness(undefined);
 c.snapshot={round:{phase:'active'}};
 await get('share').onclick();
 const link=get('invite-link').value;
 assert.match(get('invite-fallback-help').textContent,/после раунда/);
 c.syncInviteHelp({phase:'settling'});
 assert.match(get('invite-fallback-help').textContent,/после сохранения/);
 c.syncInviteHelp({phase:'finished'});
 assert.equal(get('invite-fallback-help').textContent,'Скопируй ссылку вручную и отправь её другу.');
 assert.equal(get('invite-link').value,link);
});

test('native share is invoked in the click, strips other URL data, and ignores a second click while pending',async()=>{
 const writes=[],shares=[];
 let finish;
 const {c,get}=harness({async writeText(value){writes.push(value);}},{
  share(payload){shares.push({...payload});return new Promise(resolve=>{finish=resolve;});}
 });
 c.location.href='https://example.test/online/?room=OTHER&source=ignored#private';
 c.session={room:'ABC234',password:'not-shared',key:'not-shared'};
 const click=get('native-share').onclick();
 assert.deepEqual(shares,[{title:'Змейка.io',url:'https://example.test/online/?room=ABC234'}]);
 await get('native-share').onclick();
 assert.equal(shares.length,1);
 finish();await click;
 assert.deepEqual(writes,[]);
 assert.equal(get('invite-fallback').hidden,true);
});

test('native share cancel is silent and a native failure offers manual copy without touching the clipboard',async()=>{
 let name='AbortError',writes=0;
 const {get,doc}=harness({async writeText(){writes++;}},{
  async share(){throw Object.assign(Error('test'),{name});}
 });
 await get('native-share').onclick();
 assert.equal(get('invite-fallback').hidden,true);
 assert.equal(get('invite-status').textContent,'');
 name='NotAllowedError';
 await get('native-share').onclick();
 assert.equal(get('invite-link').value,'https://example.test/online/?room=ABC234');
 assert.equal(doc.activeElement,get('invite-link'));
 assert.equal(writes,0);
});

test('a late native-share failure cannot disclose an old room or unlock the new pending share',async()=>{
 const decline=[];
 const {c,get}=harness(undefined,{share(){return new Promise((_,no)=>decline.push(no));}});
 const onOld=get('native-share').onclick();
 c.session={room:'ABC238'}; c.resetInviteFallback();
 const onNew=get('native-share').onclick();
 decline[0](Error('native_failure'));await onOld;
 assert.equal(get('invite-fallback').hidden,true);
 await get('native-share').onclick();
 assert.equal(decline.length,2);
 decline[1](Error('native_failure'));await onNew;
 assert.equal(get('invite-link').value,'https://example.test/online/?room=ABC238');
});

test('native share availability does not replace the explicit clipboard action',async()=>{
 const writes=[],shares=[];
 const {get}=harness({async writeText(value){writes.push(value);}},{
  async share(payload){shares.push(payload);throw Object.assign(Error('none'),{name:'AbortError'});}
 });
 await get('native-share').onclick();
 assert.equal(shares.length,1);assert.deepEqual(writes,[]);
 assert.equal(get('invite-fallback').hidden,true);
 await get('share').onclick();
 assert.deepEqual(writes,['https://example.test/online/?room=ABC234']);
 assert.equal(shares.length,1);assert.equal(get('invite-status').textContent,'Ссылка скопирована.');
});

test('native failure restores focus to Share and leaves Copy available',async()=>{
 const {get,doc}=harness({async writeText(){}},{async share(){throw Error('not_allowed');}});
 doc.activeElement=get('native-share');
 await get('native-share').onclick();
 assert.equal(get('native-share').attributes.get('aria-expanded'),'true');
 assert.equal(doc.activeElement,get('invite-link'));
 get('dismiss-invite').onclick();
 assert.equal(get('native-share').attributes.get('aria-expanded'),'false');
 assert.equal(doc.activeElement,get('native-share'));
});

test('an explicit copy suppresses stale failure from a still-pending native prompt without invoking it again',async()=>{
 let decline,calls=0;
 const {get}=harness({async writeText(){}},{share(){calls++;return new Promise((_,no)=>decline=no);}});
 const native=get('native-share').onclick();
 await get('share').onclick(); await get('native-share').onclick();
 assert.equal(calls,1);
 decline(Error('late')); await native;
 assert.equal(get('invite-fallback').hidden,true);
 assert.equal(get('invite-status').textContent,'Ссылка скопирована.');
});

test('a password-room invite mentions the list during a round without sharing secrets',async()=>{
 const writes=[];
 const {c,get}=harness({async writeText(link){writes.push(link);throw Error('denied');}});
 c.session={room:'ABC234',roomAccess:'password',password:'fake-private'};
 c.snapshot={round:{phase:'active'}};
 await get('share').onclick();
 assert.deepEqual(writes,['https://example.test/online/?room=ABC234']);
 assert.match(get('invite-fallback-help').textContent,/следующий раунд через список комнат.*Передай его отдельно/);
 c.syncInviteHelp({phase:'finished'});
 assert.match(get('invite-fallback-help').textContent,/Скопируй ссылку вручную.*Передай его отдельно/);
 const copy=harness({async writeText(link){writes.push(link);}},{timers:{set:()=>1,clear:()=>{}}});
 copy.c.session=c.session;
 await copy.get('share').onclick();
 assert.match(copy.get('invite-status').textContent,/Передай пароль комнаты отдельно/);
 assert.equal(get('invite-link').value,writes[1]);
});
