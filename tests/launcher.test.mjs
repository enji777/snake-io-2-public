import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {cp,mkdtemp,mkdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const source=dirname(dirname(fileURLToPath(import.meta.url)));
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'snake-launcher-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const project=join(root,'game'),cwd=join(root,'another directory');
 await mkdir(cwd);
 await cp(source,project,{recursive:true,filter:path=>
  !relative(source,path).split(sep).some(part=>['.git','node_modules','data','data-tournament'].includes(part))});
 return {project,cwd};
}

function launch({project,cwd},port='0',more={}){
 const child=spawn(process.execPath,[join(project,'launcher.mjs')],{
  cwd,env:{...process.env,PORT:port,HOST:'0.0.0.0',SNAKE_NO_OPEN:'1',SNAKE_LOCAL_TOURNAMENT:'0',...more},
  stdio:['ignore','pipe','pipe']
 });
 let stdout='',stderr='';
 const finished=new Promise((resolve,reject)=>{
  child.once('error',reject);
  child.once('close',(code,signal)=>resolve({code,signal,stdout,stderr}));
 });
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',data=>{stdout+=data;});
 child.stderr.on('data',data=>{stderr+=data;});
 const ready=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('Launcher did not provide a URL: '+stdout+stderr)),8000);
  const inspect=()=>{
   const url=stdout.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
   if(url){clearTimeout(timer);child.stdout.off('data',inspect);resolve(url);}
  };
  child.stdout.on('data',inspect);
  finished.then(result=>{
   clearTimeout(timer);child.stdout.off('data',inspect);
   reject(new Error('Launcher exited before ready: '+result.stdout+result.stderr));
  },error=>{clearTimeout(timer);reject(error);});
 });
 // Invalid configuration tests intentionally exit without producing a URL.
 ready.catch(()=>{});
 return {child,ready,finished,async stop(signal='SIGTERM'){
  if(child.exitCode===null&&child.signalCode===null)child.kill(signal);
  return finished;
 }};
}

const request=(url,path,{cookie,data}={})=>fetch(url+path,{
 method:data===undefined?'GET':'POST',signal:AbortSignal.timeout(6000),
 headers:{...(cookie?{cookie}:{}),...(data===undefined?{}:{'content-type':'application/json'})},
 body:data===undefined?undefined:JSON.stringify(data)
});

test('launcher creates project-local durable profiles from a foreign cwd and closes on signals',async t=>{
 const place=await fixture(t);
 let run=launch(place);
 t.after(()=>run.stop());
 const url=await run.ready;
 assert.equal((await request(url,'health')).status,200);
 const password='synthetic-launcher-password-173';
 const registered=await request(url,'api/account/register',{data:{username:'Launcher_User',password}});
 assert.equal(registered.status,201);
 const cookie=registered.headers.get('set-cookie').split(';',1)[0];
 assert.equal((await registered.json()).balance,100);
 assert.ok((await stat(join(place.project,'data','snake-accounts.sqlite'))).isFile());
 await assert.rejects(stat(join(place.cwd,'snake-accounts.sqlite')),error=>error.code==='ENOENT');
 await assert.rejects(stat(join(place.cwd,'data')),error=>error.code==='ENOENT');
 const stopped=await run.stop('SIGTERM');
 assert.equal(stopped.code,0);assert.equal(stopped.signal,null);
 assert.match(stopped.stdout,/Сохранения останутся/);
 assert.doesNotMatch(stopped.stdout,/Прогресс «Классики» в браузере привязан/);
 run=launch(place);
 const reopened=await run.ready;
 const saved=await request(reopened,'api/account/me',{cookie});
 assert.equal(saved.status,200);
 assert.equal((await saved.json()).name,'Launcher_User');
 const login=await request(reopened,'api/account/login',{data:{username:'Launcher_User',password}});
 assert.equal(login.status,200);assert.equal((await login.json()).balance,100);
 const interrupted=await run.stop('SIGINT');
 assert.equal(interrupted.code,0);assert.equal(interrupted.signal,null);
});

test('a busy requested port falls back to live loopback and explains the previous Classic save address without probing it',async t=>{
 const place=await fixture(t);
 let occupiedConnections=0;
 const occupied=createServer(socket=>{occupiedConnections++;socket.destroy();}).listen(0,'127.0.0.1');
 await once(occupied,'listening');
 t.after(()=>new Promise(resolve=>occupied.close(resolve)));
 const busy=occupied.address().port;
 const run=launch(place,String(busy));t.after(()=>run.stop());
 const url=await run.ready;
 assert.equal(new URL(url).hostname,'127.0.0.1');
 assert.notEqual(Number(new URL(url).port),busy);
 assert.equal((await request(url,'health')).status,200);
 const result=await run.stop();
 assert.equal(result.code,0);assert.equal(result.signal,null);
 assert.match(result.stdout,new RegExp('Порт '+busy+' занят'));
 const readyAt=result.stdout.indexOf('Змейка.io готова: '+url);
 const helpAt=result.stdout.indexOf('Прогресс «Классики» в браузере привязан');
 assert.ok(readyAt>=0&&helpAt>readyAt);
 assert.ok(result.stdout.includes('к прежнему адресу (порт '+busy+') и не переносится на новый порт.'));
 assert.match(result.stdout,/Когда прежний порт освободится, запусти на нём игру/);
 assert.match(result.stdout,/вручную через «Копия прогресса классики»/);
 assert.match(result.stdout,/Данные аккаунта хранятся отдельно в папке data/);
 assert.equal(occupiedConnections,0);
 assert.equal(occupied.listening,true);
});

test('invalid PORT fails clearly before any account database is created',async t=>{
 const place=await fixture(t);
 for(const port of ['not-a-port','65536','-1','']){
  const run=launch(place,port);
  const result=await run.finished;
  assert.equal(result.code,1,port);assert.equal(result.signal,null);
  assert.match(result.stderr,/PORT должен быть целым числом от 0 до 65535/);
  assert.doesNotMatch(result.stdout,/http:\/\/127/);
 }
 await assert.rejects(stat(join(place.project,'data')),error=>error.code==='ENOENT');
});

test('two launches of one installation share the verified live address',async t=>{
 const place=await fixture(t);
 const first=launch(place),second=launch(place);
 t.after(()=>Promise.all([first.stop(),second.stop()]));
 const [a,b]=await Promise.all([first.ready,second.ready]);
 assert.equal(a,b);
 const reuse=await Promise.race([first.finished,second.finished]);
 assert.equal(reuse.code,0);
 assert.match(reuse.stdout,/уже запущена/);
 assert.equal((await request(a,'health')).status,200);
});

test('launcher remembers the fallback port while the first choice remains occupied',async t=>{
 const place=await fixture(t);
 let probes=0;
 const occupy=createServer(socket=>{probes++;socket.destroy();}).listen(0,'127.0.0.1');
 await once(occupy,'listening');
 t.after(()=>new Promise(resolve=>occupy.close(resolve)));
 const requested=String(occupy.address().port);
 let run=launch(place,requested);
 t.after(()=>run.stop());
 const first=await run.ready;
 assert.equal((await run.stop()).code,0);
 run=launch(place,requested);
 assert.equal(await run.ready,first);
 assert.equal(probes,0);
});

test('a crashed launcher leaves no permanent start lock',async t=>{
 const place=await fixture(t);
 let run=launch(place);
 t.after(()=>run.stop());
 const first=await run.ready;
 const port=new URL(first).port;
 assert.equal((await run.stop('SIGKILL')).signal,'SIGKILL');
 run=launch(place,port);
 assert.equal(await run.ready,first);
 assert.equal((await request(first,'health')).status,200);
});

test('one opt-in opens the tournament on a second loopback with isolated persistent test accounts',async t=>{
 const place=await fixture(t);
 const standard=launch(place);t.after(()=>standard.stop());
 const plain=await standard.ready;
 const opt={SNAKE_LOCAL_TOURNAMENT:'1'};
 let tour=launch(place,'0',opt);t.after(()=>tour.stop());
 let local=await tour.ready;
 assert.notEqual(plain,local);
 assert.equal(new URL(local).hostname,'127.0.0.1');
 assert.doesNotMatch(await (await request(plain,'')).text(),/id="clan-cup"/);
 assert.match(await (await request(local,'')).text(),/id="clan-cup"[^>]+data-clan-cup-draft/);
 assert.equal((await request(plain,'clan-cup/draft')).status,404);
 assert.equal((await request(local,'clan-cup/draft')).status,401);
 const login={username:'TournamentFixture',password:'only-local-test-tournament'};
 const testAccount=await request(local,'api/account/register',{data:login});
 assert.equal(testAccount.status,201);
 const regular=await request(plain,'api/account/register',{data:{username:'RegularFixture',password:'only-ordinary-fixture'}});
 assert.equal(regular.status,201);
 const testCookie=testAccount.headers.get('set-cookie').split(';',1)[0];
 const regularCookie=regular.headers.get('set-cookie').split(';',1)[0];
 assert.match(testCookie,/^snake_tournament_session=/);
 assert.match(regularCookie,/^snake_session=/);
 const combined=regularCookie+'; '+testCookie;
 assert.equal((await (await request(local,'api/account/me',{cookie:combined})).json()).name,login.username);
 assert.equal((await (await request(plain,'api/account/me',{cookie:combined})).json()).name,'RegularFixture');
 const logout=await request(local,'api/account/logout',{cookie:combined,data:{}});
 assert.match(logout.headers.get('set-cookie'),/^snake_tournament_session=;/);
 assert.equal((await (await request(plain,'api/account/me',{cookie:regularCookie})).json()).name,'RegularFixture');
 assert.equal((await request(plain,'api/account/login',{data:login})).status,401);
 for(const dir of ['data','data-tournament'])assert.ok((await stat(join(place.project,dir,'snake-accounts.sqlite'))).isFile());
 const completed=await tour.stop();
 assert.equal(completed.code,0);
 assert.match(completed.stdout,/Сохранения останутся в папке data-tournament/);
 tour=launch(place,'0',opt);local=await tour.ready;
 assert.equal((await request(local,'api/account/login',{data:login})).status,200);
 assert.equal((await request(plain,'api/account/login',{data:login})).status,401);
});
