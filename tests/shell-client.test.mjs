import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// The browser serves both modules at /. Keep the complete shell module and only
// resolve its browser-relative imports for this Node test environment.
const source=await readFile(new URL('../unified/shell.js',import.meta.url),'utf8');
const skinURL=new URL('../online/public/skins.js',import.meta.url).href;
assert.equal(source.split("from './skins.js'").length,2);
const recoveryURL=new URL('../online/public/recovery.js',import.meta.url).href;
assert.equal(source.split("from './recovery.js'").length,2);
const {makeProfileReader,mountShell}=await import('data:text/javascript;base64,'+
 Buffer.from(source.replace("from './skins.js'",`from '${skinURL}'`).replace("from './recovery.js'",`from '${recoveryURL}'`)).toString('base64'));
const idle=()=>new Promise(resolve=>setImmediate(resolve));
const response=(status,user)=>({status,ok:status<400,json:async()=>user});
const deferred=()=>{
 let resolve,reject;
 const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
 return {promise,resolve,reject};
};

test('a late guest response cannot replace a newer signed-in profile',async()=>{
 const requests=[],painted=[],failures=[];
 const refresh=makeProfileReader({fetch:(route,options)=>{
  assert.equal(route,'/api/account/me');assert.equal(options.cache,'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  const request=deferred();requests.push(request);return request.promise;
 },paint:user=>painted.push(user),failed:error=>failures.push(error)});
 const older=refresh(),newer=refresh();
 const user={name:'Current_Pilot',balance:40,equipped:'mint'};
 requests[1].resolve(response(200,user));await newer;
 requests[0].resolve(response(401,{error:'login_required'}));await older;
 assert.deepEqual(painted,[user]);assert.deepEqual(failures,[]);
});

test('a late profile body cannot restore an account after a newer logout response',async()=>{
 const oldBody=deferred(),painted=[];let calls=0;
 const refresh=makeProfileReader({fetch:async()=>++calls===1?
  {status:200,ok:true,json:()=>oldBody.promise}:response(401,{error:'login_required'}),
  paint:user=>painted.push(user),failed:assert.fail});
 const older=refresh();await idle();
 await refresh();
 oldBody.resolve({name:'Old_Account',balance:100});await older;
 assert.deepEqual(painted,[null]);
});

test('transient failures preserve the last profile and obsolete failures do not raise a stale warning',async()=>{
 const user={name:'Still_Signed_In',balance:110};
 let visible=null,calls=0,warnings=0;
 const delayed=deferred();
 const refresh=makeProfileReader({fetch:async()=>{
  calls++;
  if(calls===2)throw Error('offline');
  if(calls===3)return delayed.promise;
  if(calls===5)return response(503,{error:'unavailable'});
  return response(200,user);
 },paint:value=>{visible=value;},failed:()=>warnings++});
 await refresh();await refresh();
 assert.equal(visible,user);assert.equal(warnings,1);
 const oldFailure=refresh();await refresh();
 delayed.reject(Error('old timeout'));await oldFailure;
 assert.equal(visible,user);assert.equal(warnings,1);
 await refresh();assert.equal(visible,user);assert.equal(warnings,2);
});

test('an intermediary 401 does not look like a confirmed guest or closed gate',async()=>{
 const painted=[],errors=[];
 const user={name:'Still_Signed_In',balance:45};
 const replies=[response(200,user),response(401,null),response(401,{error:'proxy_auth'}),
  {status:401,ok:false,json:async()=>{throw new SyntaxError('not JSON');}},
  response(401,{error:'staging_access_required'}),response(401,{error:'login_required'})];
 const refresh=makeProfileReader({fetch:async()=>replies.shift(),paint:user=>painted.push(user),
  failed:error=>errors.push(error.message)});
 while(replies.length)await refresh();
 assert.deepEqual(painted,[user,null]);
 assert.deepEqual(errors,['profile_unconfirmed','profile_unconfirmed','profile_unconfirmed','staging_access_required']);
});

test('partial profile success preserves identity until a complete summary or explicit logout',async()=>{
 const good={name:'Stable_Pilot',balance:100,equipped:'mint'},recovered={...good,balance:110};
 const body=[good,{},null,{name:' ',balance:55},{name:'Stable_Pilot',balance:'55'},
  {name:'Stable_Pilot',balance:-1},recovered];
 const painted=[],errors=[];
 const refresh=makeProfileReader({fetch:async()=>body.length?response(200,body.shift()):response(401,{error:'login_required'}),
  paint:user=>painted.push(user),failed:error=>errors.push(error.message)});
 while(body.length)await refresh();
 await refresh();
 assert.deepEqual(painted,[good,recovered,null]);
 assert.deepEqual(errors,Array(5).fill('profile_unconfirmed'));
});

class Element extends EventTarget{
 constructor(){super();this.hidden=false;this.open=false;this.disabled=false;this.textContent='';this.title='';this.dataset={};this.attributes=new Map();}
 set src(value){this.attributes.set('src',value);}
 get src(){return this.attributes.get('src');}
 setAttribute(name,value){this.attributes.set(name,String(value));}
 getAttribute(name){return this.attributes.get(name)??null;}
 removeAttribute(name){this.attributes.delete(name);}
 getBoundingClientRect(){return {left:20,top:20,right:620,bottom:400};}
 pressAt(x,y){this.dispatchEvent(Object.assign(new Event('pointerdown'),{button:0,clientX:x,clientY:y}));}
 clickAt(x,y){this.dispatchEvent(Object.assign(new Event('click'),{button:0,clientX:x,clientY:y}));}
 showModal(){this.open=true;}
 close(){if(!this.open)return;this.open=false;this.dispatchEvent(new Event('close'));}
 click(){this.dispatchEvent(new Event('click'));}
}
function shell(t,{user=null,nick='',withFinalReward=false}={}){
 const originalObserver=globalThis.MutationObserver,observations=[],observers=[];
 t.after(()=>{if(originalObserver===undefined)delete globalThis.MutationObserver;else globalThis.MutationObserver=originalObserver;});
 globalThis.MutationObserver=class{
  constructor(callback){this.callback=callback;observers.push(this);}
  observe(element,options){observations.push({element,options});}
 };
 const ids=['shell-profile','shell-classic','shell-profile-frame','shell-classic-frame',
  'shell-account-button','shell-classic-button','lobby-capacity-classic','lobby','round-results','shell-player',
  'shell-balance','shell-skin','shell-reward-note','shell-account-status','shell-account-access','join'];
 const optional=['open-final-reward-profile','open-guest-next-profile','result-reward-note'];
 if(withFinalReward)ids.push(...optional);
 const nodes=new Map(ids.map(id=>[id,new Element()]));
 const $=id=>{if(id==='arcade-skins'||id==='arcade-profile'||(optional.includes(id)&&!withFinalReward))return null;assert.ok(nodes.has(id),id);return nodes.get(id);};
 $('lobby-capacity-classic').hidden=true;$('round-results').hidden=true;$('join').elements={nick:Object.assign(new Element(),{value:nick})};
 $('shell-profile-frame').contentWindow={kind:'profile'};
 $('shell-classic-frame').contentWindow={kind:'classic'};
 const classes=new Set();
 const document=new EventTarget();document.visibilityState='visible';
 document.body={classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}}};
 document.getElementById=$;
 for(const id of ['shell-account-button','lobby-capacity-classic','round-results',...(withFinalReward?optional.slice(0,2):[])])$(id).focus=()=>{document.activeElement=$(id);};
 const closers=['shell-profile','shell-classic'].map(id=>{const el=new Element();el.dataset.shellClose=id;return el;});
 document.querySelectorAll=selector=>{assert.equal(selector,'[data-shell-close]');return closers;};
 const window=new EventTarget();window.location={origin:'http://snake.local'};
 const timers=[];window.setInterval=(callback,ms)=>{assert.equal(ms,5000);timers.push(callback);};
 const state={user,calls:0,nextError:null,nextBarrier:null,gateExpired:false};
 const fetch=async(route,options)=>{
  assert.equal(route,'/api/account/me');assert.equal(options.cache,'no-store');state.calls++;
  if(state.nextBarrier){const barrier=state.nextBarrier;state.nextBarrier=null;await barrier;}
  if(state.nextError){const error=state.nextError;state.nextError=null;throw error;}
  if(state.gateExpired)return response(401,{error:'staging_access_required'});
  return state.user?response(200,state.user):response(401,{error:'login_required'});
 };
 mountShell({document,window,fetch});
 function game({lobby,finished}){
  if(lobby!==undefined)$('lobby').hidden=!lobby;
  if(finished!==undefined)$('round-results').hidden=!finished;
  for(const observer of observers)observer.callback();
 }
 function message({origin=window.location.origin,from=$('shell-profile-frame').contentWindow,data={type:'snake-account-changed'}}={}){
  window.dispatchEvent(Object.assign(new Event('message'),{origin,source:from,data}));
 }
 return {$,window,document,classes,closers,timers,observations,state,game,message};
}

test('only the same-origin profile iframe can request a refresh; summaries use the authoritative response',async t=>{
 const x=shell(t);await idle();
 assert.equal(x.$('shell-player').textContent,'Гость');assert.equal(x.$('shell-balance').hidden,true);
 const calls=x.state.calls;
 x.message({origin:'https://unrelated.invalid'});
 x.message({from:x.$('shell-classic-frame').contentWindow});
 x.message({from:{kind:'another same-origin window'}});
 x.message({data:{type:'different-event'}});
 x.message({data:null});await idle();
 assert.equal(x.state.calls,calls);
 x.state.user={name:'Verified_Pilot',balance:40,equipped:'mint'};
 x.message({data:{type:'snake-account-changed',user:{name:'Forged',balance:99999}}});await idle();
 assert.equal(x.state.calls,calls+1);
 assert.equal(x.$('shell-player').textContent,'Verified_Pilot');
 assert.equal(x.$('shell-balance').textContent,'40 монет');assert.equal(x.$('shell-balance').hidden,false);
 assert.equal(x.$('shell-skin').textContent,'Облик: Мята');
 assert.equal(x.$('shell-account-button').textContent,'Профиль и скины');
 assert.equal(x.$('join').elements.nick.value,'Verified_Pilot');
 x.$('join').elements.nick.value='My chosen name';
 x.state.user={name:'Another_Pilot',balance:50,equipped:null};x.message();await idle();
 assert.equal(x.$('join').elements.nick.value,'My chosen name');
 x.state.user=null;x.message();await idle();
 assert.equal(x.$('shell-player').textContent,'Гость');assert.equal(x.$('shell-balance').hidden,true);
 assert.equal(x.$('shell-balance').textContent,'');
 assert.equal(x.$('shell-account-button').textContent,'Войти / профиль');
 assert.match(x.$('shell-reward-note').textContent,/Гостевые матчи — без наград/);
});

test('profile opens only in the lobby or at the final and active play unloads open modal content',async t=>{
 const x=shell(t);await idle();
 assert.equal(x.observations.length,2);
 assert.deepEqual(x.observations.map(o=>o.options),[
  {attributes:true,attributeFilter:['hidden']},{attributes:true,attributeFilter:['hidden']}]);
 let blurEvents=0;x.window.addEventListener('blur',()=>blurEvents++);
 assert.equal(x.$('shell-account-button').disabled,false);
 x.$('shell-account-button').click();
 assert.equal(x.$('shell-profile').open,true);assert.equal(x.$('shell-profile-frame').src,'/profile?embed=1');
 assert.equal(x.classes.has('shell-modal-open'),true);assert.equal(blurEvents,1);
 const calls=x.state.calls;
 x.game({lobby:false,finished:false});await idle();
 assert.equal(x.$('shell-profile').open,false);assert.equal(x.$('shell-profile-frame').src,undefined);
 assert.equal(x.classes.has('shell-modal-open'),false);
 assert.equal(x.$('shell-account-button').disabled,true);assert.match(x.$('shell-account-button').title,/после матча/);
 assert.equal(x.$('shell-classic-button').disabled,true);assert.equal(x.state.calls,calls);
 // Dispatching a click deliberately bypasses native disabled-button handling:
 // the handler must still prevent an accidental or scripted modal open in play.
 x.$('shell-account-button').click();x.$('shell-classic-button').click();
 assert.equal(x.$('shell-profile').open,false);assert.equal(x.$('shell-classic').open,false);
 assert.equal(blurEvents,1);
 x.state.user={name:'Finished_Pilot',balance:110,equipped:'nebula'};
 x.game({finished:true});await idle();
 assert.equal(x.$('shell-account-button').disabled,false);assert.equal(x.$('shell-account-button').title,'');
 assert.equal(x.$('shell-classic-button').disabled,true);
 assert.equal(x.$('shell-balance').textContent,'110 монет');
 assert.equal(x.$('join').elements.nick.value,'','finishing a game must not rewrite the next nickname');
 x.$('shell-account-button').click();assert.equal(x.$('shell-profile').open,true);
 x.closers[0].click();await idle();
 assert.equal(x.$('shell-profile').open,false);assert.equal(x.$('shell-profile-frame').src,undefined);
 assert.equal(x.classes.has('shell-modal-open'),false);
});

test('classic mode stays in the lobby and both close paths remove iframe src',async t=>{
 const x=shell(t);await idle();
 x.$('shell-classic-button').click();
 assert.equal(x.$('shell-classic').open,true);assert.equal(x.$('shell-classic-frame').src,'/offline?embed=1');
 assert.equal(x.classes.has('shell-modal-open'),true);
 x.closers[1].click();
 assert.equal(x.$('shell-classic').open,false);assert.equal(x.$('shell-classic-frame').src,undefined);
 assert.equal(x.classes.has('shell-modal-open'),false);
 x.$('shell-classic-button').click();x.game({lobby:false,finished:true});await idle();
 assert.equal(x.$('shell-classic').open,false);assert.equal(x.$('shell-classic-frame').src,undefined);
 x.$('shell-classic-button').click();assert.equal(x.$('shell-classic').open,false);
 x.game({lobby:true,finished:false});await idle();
 assert.equal(x.$('shell-classic-button').disabled,false);
 x.$('shell-classic-button').click();x.$('shell-classic').pressAt(5,5);x.$('shell-classic').clickAt(5,5);
 assert.equal(x.$('shell-classic').open,false);assert.equal(x.$('shell-classic-frame').src,undefined);
 x.$('shell-account-button').click();x.$('shell-profile').pressAt(5,5);x.$('shell-profile').clickAt(5,5);await idle();
 assert.equal(x.$('shell-profile').open,false);assert.equal(x.$('shell-profile-frame').src,undefined);
});

test('a border click, crossing drag or cancelled press never closes the profile',async t=>{
 const x=shell(t);await idle();
 const modal=x.$('shell-profile');
 x.$('shell-account-button').click();
 for(const [x0,y0,x1,y1] of [[20,90,20,90],[22,90,5,90],[5,90,22,90]]){
   modal.pressAt(x0,y0);modal.clickAt(x1,y1);
   assert.equal(modal.open,true);
 }
 modal.pressAt(5,90);modal.dispatchEvent(new Event('pointercancel'));modal.clickAt(5,90);
 assert.equal(modal.open,true);
 modal.pressAt(5,90);modal.clickAt(5,90);
 assert.equal(modal.open,false);
});

test('visible signed-in summaries refresh periodically and a network failure keeps the last identity',async t=>{
 const x=shell(t,{user:{name:'Existing_Pilot',balance:100,equipped:'sunset'}});await idle();
 assert.equal(x.$('shell-skin').textContent,'Облик: Закат');
 x.state.nextError=Error('offline');x.window.dispatchEvent(new Event('focus'));await idle();
 assert.equal(x.$('shell-player').textContent,'Existing_Pilot');assert.equal(x.$('shell-balance').textContent,'100 монет');
 assert.match(x.$('shell-account-status').textContent,/временно недоступен/);
 x.state.user={...x.state.user,balance:110};x.timers[0]();await idle();
 assert.equal(x.$('shell-balance').textContent,'110 монет');assert.equal(x.$('shell-account-status').textContent,'');
 const calls=x.state.calls;x.document.visibilityState='hidden';
 x.timers[0]();x.window.dispatchEvent(new Event('focus'));x.document.dispatchEvent(new Event('visibilitychange'));await idle();
 assert.equal(x.state.calls,calls);
 x.document.visibilityState='visible';x.document.dispatchEvent(new Event('visibilitychange'));await idle();
 assert.equal(x.state.calls,calls+1);
 x.state.user=null;x.message();await idle();const signedOutCalls=x.state.calls;
 x.timers[0]();await idle();assert.equal(x.state.calls,signedOutCalls);
});

test('signing out clears an account-suggested nickname but not one the player typed',async t=>{
 const x=shell(t,{user:{name:'First_Pilot',balance:100}});await idle();
 const nick=x.$('join').elements.nick;
 assert.equal(nick.value,'First_Pilot');
 x.state.user=null;x.message();await idle();assert.equal(nick.value,'');
 x.state.user={name:'Second_Pilot',balance:100};x.message();await idle();
 assert.equal(nick.value,'Second_Pilot');
 nick.dispatchEvent(new Event('input'));
 x.state.user=null;x.message();await idle();
 assert.equal(nick.value,'Second_Pilot');
});

test('Escape from the profile document closes the outer dialog, not the classic game',async t=>{
 const x=shell(t);await idle();
 const profile=x.$('shell-profile'),profileFrame=x.$('shell-profile-frame');
 const confirmation={open:true};
 const inside=Object.assign(new EventTarget(),{location:{pathname:'/profile'},
  getElementById:id=>id==='shop-confirm'?confirmation:null});
 profileFrame.contentDocument=inside;
 x.$('shell-account-button').click();
 profileFrame.dispatchEvent(new Event('load'));
 const escapeInner=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'});
 inside.dispatchEvent(escapeInner);
 assert.equal(escapeInner.defaultPrevented,false,'native inner cancel must still run');
 assert.equal(profile.open,true);
 confirmation.open=false;
 const heldEscape=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape',repeat:true});
 inside.dispatchEvent(heldEscape);
 assert.equal(profile.open,true);
 const escape=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'});
 inside.dispatchEvent(escape);
 assert.equal(escape.defaultPrevented,true);assert.equal(profile.open,false);
 const classic=x.$('shell-classic');
 x.$('shell-classic-button').click();
 const classicFrame=x.$('shell-classic-frame');
 classicFrame.contentDocument=Object.assign(new EventTarget(),{location:{pathname:'/offline'}});
 classicFrame.dispatchEvent(new Event('load'));
 classicFrame.contentDocument.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}));
 assert.equal(classic.open,true);
});

test('signed ordinary result opens the same profile at owned history and restores exact focus',async t=>{
 const x=shell(t,{user:{name:'Signed',balance:42},withFinalReward:true});
 await idle();
 const action=x.$('open-final-reward-profile'),note=x.$('result-reward-note'),dialog=x.$('shell-profile');
 assert.equal(action.hidden,true);
 note.dataset.resultProfile='1';x.game({lobby:false,finished:true});await idle();
 assert.equal(action.hidden,false);
 const calls=x.state.calls;
 action.click();
 assert.equal(dialog.open,true);
 assert.equal(x.$('shell-profile-frame').src,'/profile?embed=1&view=matches');
 assert.equal(x.state.calls,calls,'uses existing frame, no extra parent polling on open');
 dialog.close();
 assert.equal(x.document.activeElement,action);
 x.$('shell-account-button').click();
 assert.equal(x.$('shell-profile-frame').src,'/profile?embed=1','normal profile still starts normally');
 dialog.close();
 note.dataset.resultProfile='0';x.game({finished:true});
 assert.equal(action.hidden,true);
 assert.equal(x.observations.length,3);
});

test('guests and cleared finals cannot open the match-status shortcut',async t=>{
 const x=shell(t,{withFinalReward:true});await idle();
 const action=x.$('open-final-reward-profile'),note=x.$('result-reward-note');
 note.dataset.resultProfile='1';x.game({lobby:false,finished:true});
 await idle();assert.equal(action.hidden,true);
 action.click();assert.equal(x.$('shell-profile').open,false);
 x.state.user={name:'Signed',balance:42};x.message();await idle();
 assert.equal(action.hidden,false);
 action.click();assert.equal(x.$('shell-profile').open,true);
 x.game({lobby:false,finished:false});
 assert.equal(action.hidden,true);assert.equal(x.$('shell-profile').open,false);
});


test('a guest result opens general sign-in for future matches and restores visible focus',async t=>{
 const x=shell(t,{withFinalReward:true});
 await idle();
 const next=x.$('open-guest-next-profile'),reward=x.$('open-final-reward-profile'),note=x.$('result-reward-note');
 assert.equal(next.hidden,true);
 note.dataset.resultGuest='1';note.dataset.resultProfile='0';
 x.game({lobby:false,finished:true});await idle();
 assert.equal(next.hidden,false);assert.equal(reward.hidden,true);
 next.click();
 assert.equal(x.$('shell-profile-frame').src,'/profile?embed=1');
 x.closers[0].click();await idle();
 assert.equal(x.document.activeElement,next);
 next.click();
 x.state.user={name:'GuestNowSigned',balance:100};x.message();await idle();
 assert.equal(next.hidden,true);assert.equal(reward.hidden,true);
 x.closers[0].click();await idle();
 assert.equal(x.document.activeElement,x.$('shell-account-button'));
 x.game({lobby:false,finished:false});
 await idle();next.click();
 assert.equal(x.$('shell-profile').open,false);
});

test('a guest summary failure gets one visible automatic retry until an authoritative response',async t=>{
 const x=shell(t);await idle();
 const fail=async ()=>{
  x.state.nextError=Error('transient failure');x.window.dispatchEvent(new Event('focus'));await idle();
 };
 const status=x.$('shell-account-status');
 await fail();
 assert.match(status.textContent,/Попробуем обновить/);
 const calls=x.state.calls;
 x.document.visibilityState='hidden';x.timers[0]();await idle();
 assert.equal(x.state.calls,calls);
 x.document.visibilityState='visible';
 x.state.nextError=Error('retry failed');x.timers[0]();await idle();assert.equal(x.state.calls,calls+1);
 assert.equal(status.textContent,'Профиль временно недоступен.');
 x.timers[0]();await idle();assert.equal(x.state.calls,calls+1);
 x.window.dispatchEvent(new Event('focus'));await idle();assert.equal(status.textContent,'');
 await fail();x.timers[0]();await idle();assert.equal(status.textContent,'');
 const recovered=x.state.calls;
 x.timers[0]();await idle();assert.equal(x.state.calls,recovered);
 assert.equal(x.$('shell-player').textContent,'Гость');
});


test('the recovery interval does not replace an already pending foreground read',async t=>{
 const x=shell(t);await idle();
 x.state.nextError=Error('transient failure');x.window.dispatchEvent(new Event('focus'));await idle();
 let resume;
 x.state.nextBarrier=new Promise(resolve=>{resume=resolve;});
 x.window.dispatchEvent(new Event('focus'));await idle();
 const calls=x.state.calls;
 x.timers[0]();await idle();assert.equal(x.state.calls,calls);
 resume();await idle();
 assert.equal(x.$('shell-account-status').textContent,'');
 x.timers[0]();await idle();assert.equal(x.state.calls,calls);
});

test('the shell defers profile reads during play and catches up on the visible final or lobby',async t=>{
 const x=shell(t,{user:{name:'Quiet_Pilot',balance:100,equipped:null}});await idle();
 const before=x.state.calls;
 x.game({lobby:false,finished:false});
 x.timers[0]();
 x.window.dispatchEvent(new Event('focus'));
 x.document.visibilityState='hidden';
 x.document.dispatchEvent(new Event('visibilitychange'));
 x.document.visibilityState='visible';
 x.document.dispatchEvent(new Event('visibilitychange'));
 x.window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
 x.message();
 await idle();
 assert.equal(x.state.calls,before);
 assert.equal(x.$('shell-balance').textContent,'100 монет');

 x.state.user={name:'Quiet_Pilot',balance:110,equipped:null};
 x.document.visibilityState='hidden';
 x.game({finished:true});x.timers[0]();await idle();
 assert.equal(x.state.calls,before);
 x.document.visibilityState='visible';
 x.document.dispatchEvent(new Event('visibilitychange'));await idle();
 assert.equal(x.state.calls,before+1);
 assert.equal(x.$('shell-balance').textContent,'110 монет');

 x.game({finished:false});
 x.state.user=null;
 x.game({lobby:true});await idle();
 assert.equal(x.state.calls,before+2);
 assert.equal(x.$('shell-player').textContent,'Гость');
});

test('expired staging code is not an account logout or a reason to poll forever',async t=>{
 const x=shell(t,{user:{name:'Stable_Pilot',balance:120,equipped:null},withFinalReward:true});await idle();
 x.$('shell-account-button').focus();
 x.$('shell-account-access').focus=()=>{x.document.activeElement=x.$('shell-account-access');};
 x.state.gateExpired=true;
 x.timers[0]();await idle();
 assert.match(x.$('shell-account-status').textContent,/код доступа, а не пароль/);
 assert.equal(x.$('shell-account-access').hidden,false);
 assert.equal(x.$('shell-account-button').disabled,true);
 assert.equal(x.$('shell-player').textContent,'Профиль недоступен');
 assert.equal(x.$('shell-balance').textContent,'');
 assert.equal(x.$('shell-balance').hidden,true);
 assert.equal(x.document.activeElement,x.$('shell-account-access'));
 x.$('shell-account-button').click();
 assert.equal(x.$('shell-profile').open,false);
 const calls=x.state.calls;
 x.timers[0]();await idle();
 assert.equal(x.state.calls,calls);
 x.state.gateExpired=false;
 x.window.dispatchEvent(new Event('focus'));await idle();
 assert.equal(x.$('shell-account-access').hidden,true);
 assert.equal(x.$('shell-account-button').disabled,false);
 assert.equal(x.$('shell-player').textContent,'Stable_Pilot');
 assert.equal(x.$('shell-balance').textContent,'120 монет');
 assert.equal(x.document.activeElement,x.$('shell-account-button'));
});

test('the visible training fallback opens Classic lazily and returns focus',async t=>{
 const x=shell(t);await idle();
 const fallback=x.$('lobby-capacity-classic'),dialog=x.$('shell-classic'),frame=x.$('shell-classic-frame');
 const profileCalls=x.state.calls;
 assert.equal(fallback.getAttribute('data-classic-ready'),'true');
 fallback.click();
 assert.equal(frame.src,undefined);
 fallback.hidden=false;fallback.click();
 assert.equal(dialog.open,true);
 assert.equal(frame.src,'/offline?embed=1');
 dialog.close();
 assert.equal(frame.src,undefined);
 assert.equal(x.document.activeElement,fallback);
 assert.equal(x.state.calls,profileCalls);
 x.game({lobby:false});fallback.click();
 assert.equal(dialog.open,false);
});

test('the lobby recovers on connectivity return after the guest retry is exhausted',async t=>{
 const x=shell(t);await idle();
 for(const trigger of [()=>x.window.dispatchEvent(new Event('focus')),x.timers[0]]){
  x.state.nextError=Error('offline');trigger();await idle();
 }
 const calls=x.state.calls;
 x.state.user={name:'Recovered_Pilot',balance:42};
 x.document.visibilityState='hidden';
 x.window.dispatchEvent(new Event('online'));await idle();
 assert.equal(x.state.calls,calls);
 x.document.visibilityState='visible';
 x.game({lobby:false,finished:false});
 x.window.dispatchEvent(new Event('online'));await idle();
 assert.equal(x.state.calls,calls);
 x.game({lobby:true,finished:false});await idle();
 assert.equal(x.$('shell-balance').textContent,'42 монет');
 x.state.user.balance=45;
 x.window.dispatchEvent(new Event('online'));await idle();
 assert.equal(x.state.calls,calls+2);
 assert.equal(x.$('shell-balance').textContent,'45 монет');
});

test('foreground events share a pending lobby profile read, but reconnect and account change refresh it',async t=>{
 const x=shell(t,{user:{name:'First_Pilot',balance:20}});await idle();
 const held=deferred();x.state.nextBarrier=held.promise;
 const calls=x.state.calls;
 x.window.dispatchEvent(new Event('focus'));
 x.document.dispatchEvent(new Event('visibilitychange'));
 x.window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
 await idle();
 assert.equal(x.state.calls,calls+1);
 x.state.user={name:'Next_Pilot',balance:30};
 x.window.dispatchEvent(new Event('online'));await idle();
 assert.equal(x.state.calls,calls+2);
 assert.equal(x.$('shell-player').textContent,'Next_Pilot');
 x.state.user=null;x.message();await idle();
 assert.equal(x.state.calls,calls+3);
 assert.equal(x.$('shell-player').textContent,'Гость');
 x.state.user={name:'Obsolete_Pilot',balance:999};held.resolve();await idle();
 assert.equal(x.$('shell-player').textContent,'Гость');
 assert.equal(x.$('shell-balance').hidden,true);
});

test('without native modal dialogs the lobby opens standalone routes, never during play',async t=>{
 const x=shell(t);await idle();
 const navigated=[];
 x.window.location.assign=path=>navigated.push(path);
 x.$('shell-profile').showModal=undefined;
 x.$('shell-classic').showModal=undefined;
 x.$('shell-account-button').click();
 x.$('shell-classic-button').click();
 assert.deepEqual(navigated,['/profile','/offline']);
 assert.equal(x.$('shell-profile-frame').src,undefined);
 assert.equal(x.$('shell-classic-frame').src,undefined);
 assert.equal(x.classes.has('shell-modal-open'),false);
 x.game({lobby:false,finished:false});
 x.$('shell-account-button').click();
 x.$('shell-classic-button').click();
 assert.deepEqual(navigated,['/profile','/offline']);
});

test('losing a focused profile shortcut keeps the keyboard beside an accepted result',async t=>{
 const x=shell(t,{user:{name:'Signed',balance:42},withFinalReward:true});
 await idle();
 const next=x.$('open-guest-next-profile'),reward=x.$('open-final-reward-profile');
 const note=x.$('result-reward-note'),results=x.$('round-results');
 note.dataset.resultProfile='1';
 x.game({lobby:false,finished:true});await idle();
 reward.focus();
 x.state.user=null;x.message();await idle();
 assert.equal(reward.hidden,true);
 assert.equal(x.document.activeElement,results);

 note.dataset.resultProfile='0';note.dataset.resultGuest='1';
 x.game({finished:true});assert.equal(next.hidden,false);
 next.focus();
 x.state.user={name:'GuestNowSigned',balance:100};x.message();await idle();
 assert.equal(next.hidden,true);
 assert.equal(x.document.activeElement,results);
});

test('a changing shortcut does not pull focus out of an open modal or into an active match',async t=>{
 const x=shell(t,{user:{name:'Signed',balance:42},withFinalReward:true});await idle();
 const note=x.$('result-reward-note'),reward=x.$('open-final-reward-profile'),profile=x.$('shell-profile');
 note.dataset.resultProfile='1';x.game({lobby:false,finished:true});await idle();
 reward.focus();reward.click();assert.equal(profile.open,true);
 x.state.user=null;x.message();await idle();
 assert.equal(x.document.activeElement,reward,'must not focus behind the open modal');
 profile.close();await idle();
 x.state.user={name:'SignedAgain',balance:42};x.message();await idle();
 reward.focus();x.game({finished:false});
 assert.equal(reward.hidden,true);
 assert.equal(x.document.activeElement,reward,'must not explicitly focus hidden results or disabled lobby');
});
