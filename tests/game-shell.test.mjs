import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeUnifiedServer} from '../server.mjs';
import {makeServer} from '../online/server.mjs';

async function setup(t,factory=makeUnifiedServer){
 const server=factory();server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.stop());
 const base='http://127.0.0.1:'+server.address().port;
 return route=>fetch(base+route,{signal:AbortSignal.timeout(4000)});
}
function directives(response){
 const value=response.headers.get('content-security-policy');
 assert.ok(value,'served HTML must declare its content policy');
 return Object.fromEntries(value.split(';').filter(part=>part.trim()).map(part=>{
  const [name,...sources]=part.trim().split(/\s+/);return [name,sources];
 }));
}
async function html(get,route){
 const response=await get(route);assert.equal(response.status,200,route);
 assert.match(response.headers.get('content-type'),/^text\/html\b/);
 return {response,body:await response.text()};
}

test('one game is served at root and both online aliases, with an account panel and lobby-only classic entry',async t=>{
 const get=await setup(t);
 const [root,online,slash]=await Promise.all(['/', '/online', '/online/'].map(path=>html(get,path)));
 assert.equal(root.body,online.body);assert.equal(root.body,slash.body);
 const ids=[...root.body.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
 for(const id of ['join','board','game','lobby','solo','quick','shell-player','shell-balance','shell-skin',
  'shell-account-button','shell-profile','shell-profile-frame','shell-classic-button','shell-classic','shell-classic-frame']){
  assert.equal(ids.filter(value=>value===id).length,1,id+' must exist exactly once');
 }
 assert.match(root.body,/<canvas\b[^>]*\bid="board"/);
 assert.match(root.body,/<script\b[^>]*src="\/client\.js"/);
 assert.match(root.body,/<script\b[^>]*src="\/shell\.js"/);
 assert.match(root.body,/<link\b[^>]*href="\/shell\.css"/);
 const lobby=/<section\b[^>]*\bid="lobby"[^>]*>([\s\S]*?)<\/section>/.exec(root.body)?.[1];
 assert.ok(lobby);assert.match(lobby,/id="shell-classic-button"/);
 for(const kind of ['profile','classic']){
  const dialog=new RegExp('<dialog\\b[^>]*\\bid="shell-'+kind+'"[^>]*>([\\s\\S]*?)<\\/dialog>').exec(root.body)?.[1];
  assert.ok(dialog,kind+' panel must be a dialog');
  assert.match(dialog,new RegExp('<iframe\\b[^>]*\\bid="shell-'+kind+'-frame"'));
 }
});

test('game and shell assets use same-origin loading, correct MIME types and non-embeddable game CSP',async t=>{
 const get=await setup(t),{response}=await html(get,'/');
 const policy=directives(response);
 for(const directive of ['script-src','style-src','connect-src','frame-src'])
  assert.deepEqual(policy[directive],["'self'"],directive);
 assert.deepEqual(policy['frame-ancestors'],["'none'"]);
 assert.deepEqual(policy['base-uri'],["'none'"]);
 for(const [route,type] of [['/shell.js',/^text\/javascript\b/],['/shell.css',/^text\/css\b/],
  ['/client.js',/^text\/javascript\b/],['/skins.js',/^text\/javascript\b/],['/peer-timeline.js',/^text\/javascript\b/],
  ['/audio.js',/^text\/javascript\b/],['/audio-events.js',/^text\/javascript\b/]]){
  const asset=await get(route);assert.equal(asset.status,200,route);
  assert.match(asset.headers.get('content-type'),type);
  assert.equal(asset.headers.get('x-content-type-options'),'nosniff');
  assert.equal(asset.headers.get('cache-control'),'no-store');
  assert.ok((await asset.text()).length>20,route+' must contain its implementation');
 }
});

test('profile works both directly and inside the game; only embed=1 permits same-origin framing',async t=>{
 const get=await setup(t);
 for(const route of ['/profile','/profile?embed=1','/profile?embed=0']){
  const {response,body}=await html(get,route),policy=directives(response);
  assert.deepEqual(policy['frame-ancestors'],[route.endsWith('embed=1')?"'self'":"'none'"]);
  assert.deepEqual(policy['form-action'],["'none'"]);
  assert.deepEqual(policy['connect-src'],["'self'"]);
  assert.deepEqual(policy['script-src'],["'self'"]);
  for(const id of ['auth','profile','shop','history'])assert.ok(body.includes('id="'+id+'"'),id);
  assert.match(body,/<script\b[^>]*src="\/panel\.js"/);
 }
 const api=await get('/api/account/me');
 assert.equal(api.status,401);assert.equal((await api.json()).error,'login_required');
});

test('classic game remains available directly and can be framed only by this game when requested',async t=>{
 const get=await setup(t);
 for(const route of ['/offline','/offline?embed=1','/offline?embed=0']){
  const {response,body}=await html(get,route),policy=directives(response);
  assert.match(body,/<title>Змейка\.io 2\.0 — офлайн<\/title>/);
  assert.match(body,/<canvas\b/);
  assert.deepEqual(policy['frame-ancestors'],[route.endsWith('embed=1')?"'self'":"'none'"]);
  assert.deepEqual(policy['base-uri'],["'none'"]);
 }
});

test('standalone guest server keeps its original game and does not expose the unified account shell',async t=>{
 const get=await setup(t,makeServer),{response,body}=await html(get,'/');
 assert.match(body,/<canvas\b[^>]*\bid="board"/);
 assert.doesNotMatch(body,/id="shell-(?:profile|account-button|player)"|src="\/shell\.js"/);
 assert.deepEqual(directives(response)['frame-ancestors'],["'none'"]);
 for(const route of ['/shell.js','/shell.css','/profile','/offline'])assert.equal((await get(route)).status,404,route);
});

test('lobby explains mode rules and uses the served server profile, not account/session guesses',async t=>{
 const [game,guest,closed]=await Promise.all([
  setup(t),setup(t,makeServer),setup(t,()=>makeUnifiedServer({dbPath:':memory:',temporaryAccounts:true}))
 ]);
 const [unified,standalone,testLobby]=await Promise.all([game,guest,closed].map(get=>html(get,'/')));
 for(const {body} of [unified,standalone,testLobby]){
  assert.match(body,/Правила режимов/);
  assert.match(body,/Версия приложения: <span>\d+\.\d+\.\d+<\/span>/);
  assert.match(body,/При равном счёте делите место/);
  assert.doesNotMatch(body,/<!-- lobby-(?:mode-rules|timed-copy) -->/);
 }
 assert.match(unified.body,/<dt>Классика<\/dt>/);
 assert.match(unified.body,/гостевой результат нельзя зачесть после входа/);
 assert.match(standalone.body,/В этой сборке нет аккаунтов и наград/);
 assert.doesNotMatch(standalone.body,/можно заработать монеты|<dt>Классика<\/dt>/);
 assert.match(testLobby.body,/id="temporary-accounts"/);
 assert.match(testLobby.body,/<\/span> · закрытый тест/);
});

test('temporary profile warns at both password entry and a deep link to match history',async t=>{
 const [ordinary,temporary]=await Promise.all([
  setup(t),setup(t,()=>makeUnifiedServer({dbPath:':memory:',temporaryAccounts:true}))
 ]);
 for(const path of ['/profile','/profile?embed=1&view=matches']){
  const {body}=await html(temporary,path);
  assert.match(body,/id="temporary-profile-warning"[^>]*><strong>Тестовый профиль/);
  assert.match(body,/история сбрасываются при перезапуске.*нигде больше не используешь/);
  assert.match(body,/<input name="password" type="password" aria-describedby="temporary-profile-warning"/);
  assert.match(body,/id="history-title"[^>]*aria-describedby="temporary-history-warning"/);
  assert.match(body,/id="temporary-history-warning"[^>]*>Это тестовая история матчей/);
  assert.doesNotMatch((await html(ordinary,path+(path.includes('?')?'&':'?')+'temporary=1')).body,/id="temporary-(?:profile|history)-warning"/);
 }
});

test('unified routes describe the effective Quick fallback with classic rules',async t=>{
 for(const delay of [0,15000,2750]){
  const get=await setup(t,()=>makeUnifiedServer({dbPath:':memory:',gameplayV2:false,quickBotFillMs:delay}));
  for(const path of ['/','/online','/online/']){
   const {body}=await html(get,path);
   const quick=/<dt>Быстрый матч 1 на 1<\/dt><dd>([^<]*)<\/dd>/.exec(body)?.[1];
   assert.ok(quick,path);
   assert.match(quick,/Без рейтинга и монет\./);
   assert.match(body,/<dt>Свободная арена<\/dt>/);
   if(delay===0)assert.doesNotMatch(quick,/бот/);
   else assert.ok(quick.includes('Если соперника нет '+(delay===15000?'15':'2,75')+' с, может добавиться бот с пометкой.'),quick);
  }
 }
});
