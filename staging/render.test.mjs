import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {makeStaging,digest,assertTemporaryRenderStorage} from './render.mjs';
test('staging protects room endpoints; authorised visitors share a room',async t=>{
  const pass='local-example-code',s=makeStaging({codeHash:digest(pass)});
  s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.stop());
  const base='http://127.0.0.1:'+s.address().port;
  const join=(nick,code,cookie)=>fetch(base+'/room',{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify({nick,code})});
  const login=(code,room)=>fetch(base+'/access',{method:'POST',body:new URLSearchParams({code,room}),redirect:'manual'});
  assert.equal((await fetch(base+'/health')).status,200);
  assert.match(await (await fetch(base+'/')).text(),/Код доступа/);
  assert.equal((await join('Без доступа')).status,401);
  assert.equal((await login('wrong','')).status,401);
  const a=await login(pass,'');assert.equal(a.status,303);
  const set=a.headers.get('set-cookie');assert.match(set,/HttpOnly.*SameSite=Strict.*Secure/);
  const aa=set.split(';')[0];const r1=await join('Первый','',aa);assert.equal(r1.status,201);const p1=await r1.json();
  const b=await login(pass,p1.room);assert.equal(b.headers.get('location'),'/?room='+p1.room);
  const bb=b.headers.get('set-cookie').split(';')[0];const r2=await join('Второй',p1.room,bb);assert.equal(r2.status,201);const p2=await r2.json();assert.notEqual(p2.id,p1.id);assert.equal(p2.room,p1.room);
  const stream=await fetch(base+'/room/'+p2.room+'/stream',{headers:{authorization:'Bearer '+p2.token,cookie:bb}});assert.equal(stream.status,200);const reader=stream.body.getReader();const packet=new TextDecoder().decode((await reader.read()).value);assert.match(packet,/snapshot/);await reader.cancel();
  assert.equal((await fetch(base+'/api/account/catalog')).status,401);
  assert.equal((await fetch(base+'/api/account/catalog',{headers:{cookie:bb}})).status,200);
  assert.match(await (await fetch(base+'/',{headers:{cookie:bb}})).text(),/id="temporary-accounts"/);
  assert.match(await (await fetch(base+'/profile?embed=1',{headers:{cookie:bb}})).text(),/сбрасываются при перезапуске/);
  const register=async(cookie,origin)=>fetch(base+'/api/account/register',{method:'POST',
    headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...(origin?{origin}:{})},
    body:JSON.stringify({username:'Staging_QA',password:'only-a-test-password'})});
  assert.equal((await register()).status,401);
  assert.equal((await register(bb,'https://other.invalid')).status,403);
  const acc=await register(bb);assert.equal(acc.status,201);
  const accountSet=acc.headers.get('set-cookie');assert.match(accountSet,/HttpOnly.*SameSite=Strict.*Secure/);
  const authCookie=accountSet.split(';')[0];
  assert.equal((await fetch(base+'/api/account/me',{headers:{cookie:authCookie}})).status,401);
  const profile=await fetch(base+'/api/account/me',{headers:{cookie:bb+'; '+authCookie}});
  assert.equal(profile.status,200);assert.equal((await profile.json()).balance,100);
});

test('temporary Render CLI refuses durable storage before it can listen',async()=>{
  for(const config of [{SNAKE_ACCOUNT_STORAGE:'postgres'},{SNAKE_ACCOUNT_STORAGE:'typo'},
    {SNAKE_ACCOUNT_STORAGE:'temporary-sqlite',DATABASE_URL:'postgres://synthetic:do-not-print-fixture@127.0.0.1/not_used'}]){
    const child=spawn(process.execPath,[fileURLToPath(new URL('./render.mjs',import.meta.url))],{
      env:{PATH:process.env.PATH,PORT:'0',STAGING_CODE_SHA256:digest('synthetic-only'),...config},
      stdio:['ignore','pipe','pipe'],signal:AbortSignal.timeout(6000),
    });
    let logs='';
    for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{logs+=data;});
    assert.deepEqual(await once(child,'close'),[1,null]);
    assert.match(logs,/render_temporary_entrypoint_postgres_not_supported/);
    assert.doesNotMatch(logs,/do-not-print-fixture|not_used/);
  }
  for(const config of [{},{DATABASE_URL:' '},{SNAKE_ACCOUNT_STORAGE:'temporary-sqlite'}])
    assert.doesNotThrow(()=>assertTemporaryRenderStorage(config));
});
