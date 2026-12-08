import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,symlink,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {makeUnifiedServer} from '../server.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const serverURL=new URL('../server.mjs',import.meta.url).href;
async function sandbox(t){
 const dir=await mkdtemp(pathJoin(tmpdir(),'snake-durable-runtime-')),db=pathJoin(dir,'accounts.sqlite');
 const live=new Set();
 t.after(async()=>{
  for(const p of live){if(p.exitCode===null&&p.signalCode===null){const exited=once(p,'exit');p.kill('SIGKILL');await exited;}}
  await rm(dir,{recursive:true,force:true});
 });
 const boot=async({seconds=.32,countdown=.12}={})=>{
  const code='import {makeUnifiedServer} from '+JSON.stringify(serverURL)+';'+
   'const app=makeUnifiedServer({dbPath:process.argv[1],roundOptions:JSON.parse(process.argv[2])});'+
   'app.listen(0,"127.0.0.1",()=>console.log("PORT "+app.address().port));';
  const p=spawn(process.execPath,['--input-type=module','-e',code,db,JSON.stringify({seconds,countdown})]);
  live.add(p);p.once('exit',()=>live.delete(p));
  const [buf]=await once(p.stdout,'data');const m=/PORT (\d+)/.exec(String(buf));assert.ok(m,String(buf));
  const base='http://127.0.0.1:'+m[1];
  const call=(route,{cookie,token,data,method=data===undefined?'GET':'POST'}={})=>
   fetch(base+route,{method,signal:AbortSignal.timeout(6000),
    headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},
    body:data&&JSON.stringify(data)});
  const register=async username=>{
   const r=await call('/api/account/register',{data:{username,password:'synthetic-passphrase-147'}});
   assert.equal(r.status,201);const data=await r.json();return {...data,cookie:r.headers.get('set-cookie').split(';',1)[0]};
  };
  const join=async (data,cookie)=>{const r=await call('/room',{data,cookie});assert.equal(r.status,201);return r.json();};
  const op=(actor,name,opts={})=>call('/room/'+actor.room+'/'+name,{method:'POST',token:actor.token,...opts});
  const watch=async actor=>{
   const r=await op(actor,'stream',{method:'GET'});assert.equal(r.status,200);
   const reader=r.body.getReader(),d=new TextDecoder();let buf='';
   return {close:()=>reader.cancel().catch(()=>{}),phase:async want=>{
    for(;;){
     const i=buf.indexOf('\n\n');
     if(i<0){const {done,value}=await reader.read();assert.ok(!done);buf+=d.decode(value,{stream:true});continue;}
     const e=buf.slice(0,i);buf=buf.slice(i+2);
     if(e.startsWith('event: heartbeat'))await (await op(actor,'heartbeat',{data:JSON.parse(e.split('\ndata: ')[1])})).arrayBuffer();
     if(!e.startsWith('event: snapshot'))continue;
     const frame=JSON.parse(e.split('\ndata: ')[1]);if(frame.round?.phase===want)return frame;
    }
   }};
  };
  const profile=async cookie=>(await call('/api/account/me',{cookie})).json();
  const history=async cookie=>{const r=await call('/api/account/matches',{cookie});assert.equal(r.status,200);return (await r.json()).matches;};
  const kill=async()=>{const done=once(p,'exit');p.kill('SIGKILL');assert.deepEqual(await done,[null,'SIGKILL']);};
  return {call,register,join,op,watch,profile,history,kill};
 };
 const sql=fn=>{const handle=new DatabaseSync(db);try{return fn(handle);}finally{handle.close();}};
 return {dir,db,boot,sql,rows:()=>sql(h=>h.prepare('SELECT * FROM match_lifecycle_v1').all())};
}
test('start is fail-closed and SIGKILL during an admitted paid countdown records only a technical abort',{timeout:14000},async t=>{
 const box=await sandbox(t),api=await box.boot({seconds:20,countdown:10});
 const a=await api.register('CrashStart_Player'),other=await api.register('CrashStart_Other');
 const p=await api.join({mode:'timed'},a.cookie),live=await api.watch(p);t.after(()=>live.close());
 const waiting=await live.phase('waiting');
 box.sql(db=>db.exec("CREATE TRIGGER broken_start BEFORE INSERT ON match_lifecycle_v1 BEGIN SELECT RAISE(ABORT,'storage_test'); END;"));
 const broken=await api.op(p,'start-round');
 assert.equal(broken.status,503);assert.equal((await broken.json()).error,'start_storage_unavailable');
 assert.deepEqual(box.rows(),[]);assert.deepEqual((await live.phase('waiting')).players,waiting.players);
 box.sql(db=>db.exec('DROP TRIGGER broken_start;'));
 assert.equal((await api.op(p,'start-round')).status,200);await live.phase('countdown');
 const [row]=box.rows();assert.equal(row.state,'started');
 assert.deepEqual(JSON.parse(row.start_payload).roster,[{seat:p.id,account:a.id}]);
 const alias=pathJoin(box.dir,'alias.sqlite');await symlink(box.db,alias);
 assert.throws(()=>makeUnifiedServer({dbPath:alias}),/match_authority_in_use/);
 const second=pathJoin(box.dir,'hardlink.sqlite');await link(box.db,second);
 assert.throws(()=>makeUnifiedServer({dbPath:second}),/match_authority_hardlink_unsupported/);
 await rm(second);
 assert.equal(box.rows()[0].state,'started','contender must not abort the current owner');
 await api.kill();
 const recovered=await box.boot();
 assert.equal(box.rows()[0].state,'aborted');
 const [status]=await recovered.history(a.cookie);
 assert.equal(status.id,row.match_id);assert.equal(status.state,'aborted');assert.equal(status.reason,'server_restart');
 assert.deepEqual(status.payout,{state:'none'});
 assert.deepEqual(await recovered.history(other.cookie),[]);
 const own=await recovered.call('/api/account/me',{cookie:a.cookie});
 const detail=await own.json();
 assert.deepEqual(detail.pendingMatches,[{arena:status.arena,startedAt:status.startedAt,state:'aborted',reason:'server_restart'}]);
 assert.equal(detail.balance,100);
 const spectator=await recovered.call('/api/account/me',{cookie:other.cookie});
 assert.equal((await spectator.json()).pendingMatches,undefined);

 assert.equal((await recovered.call('/api/account/matches')).status,401);
 const profile=await recovered.profile(a.cookie);assert.equal(profile.balance,100);assert.deepEqual(profile.recentMatches,[]);
});

test('SIGKILL after the durable receipt restores the identical result and pays exactly once',{timeout:14000},async t=>{
 const box=await sandbox(t),api=await box.boot();
 const a=await api.register('CrashFinal_Player'),p=await api.join({mode:'timed',arena:'ice'},a.cookie);
 const live=await api.watch(p);t.after(()=>live.close());
 box.sql(db=>db.exec("CREATE TRIGGER bad_wallet BEFORE INSERT ON ledger WHEN NEW.action_key LIKE 'match:%' BEGIN SELECT RAISE(ABORT,'wallet_test'); END;"));
 assert.equal((await api.op(p,'start-round')).status,200);
 const snapshot=await live.phase('finished');
 const [row]=box.rows(),queued=box.sql(db=>db.prepare('SELECT payload FROM match_outbox WHERE id=?').get(row.match_id));
 assert.equal(row.state,'final');assert.equal(queued.payload,row.finish_payload);
 assert.equal(JSON.parse(queued.payload).ranking[0].score,snapshot.round.ranking[0].score);
 assert.deepEqual((await api.history(a.cookie))[0].payout,{state:'queued'});
 assert.equal((await api.profile(a.cookie)).balance,100);
 await api.kill();
 box.sql(db=>db.exec('DROP TRIGGER bad_wallet;'));
 const recovered=await box.boot();
 let status;for(let i=0;i<60;i++){[status]=await recovered.history(a.cookie);if(status.payout.state==='applied')break;await delay(50);}
 assert.equal(status.id,row.match_id);assert.equal(status.state,'final');
 assert.equal(status.score,snapshot.round.ranking[0].score);assert.deepEqual(status.payout,{state:'applied',coins:10});
 assert.equal((await recovered.profile(a.cookie)).balance,110);
 await recovered.kill();
 const later=await box.boot();assert.equal((await later.profile(a.cookie)).balance,110);
 assert.deepEqual((await later.history(a.cookie))[0],status);
 assert.equal(box.sql(db=>db.prepare('SELECT payload FROM match_finals WHERE id=?').get(row.match_id).payload),queued.payload);
 assert.equal(box.sql(db=>db.prepare('SELECT count(*) n FROM ledger WHERE action_key=?').get('match:'+row.match_id).n),1);
 assert.equal(box.sql(db=>db.prepare('SELECT count(*) n FROM match_outbox WHERE id=?').get(row.match_id).n),0);
});
