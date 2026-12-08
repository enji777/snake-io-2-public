import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {appendFileSync, closeSync, openSync, realpathSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {Agent,request} from 'node:https';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

import {makeTimingPageCollector,traceFields} from './timing-pages.mjs';
import {makeTimingSpool,verifyTimingSpool} from './timing-spool.mjs';
import {makeReceivedSnapshotMeter,ssePacketBodyBytes,percentile} from './received-traffic.mjs';

const singleCapacity=process.env.SNAKE_NATIVE_LOAD_128==='1';
const recoverFull=process.env.SNAKE_NATIVE_LOAD_128_RESUME_WAVES==='1';
const fullPublicBaseline=process.env.SNAKE_NATIVE_LOAD_128_PUBLIC_WAVES==='1';
const durationMode=process.env.SNAKE_NATIVE_LOAD_DURATION;
const durationOptions=new Map([['smoke',30_000],['smoke-32',30_000],['steady-32',3_600_000],['steady-local',3_600_000],['soak-local',7_200_000]]);
assert.ok(durationMode===undefined||durationOptions.has(durationMode),'unsupported owned duration diagnostic');
const durationMs=durationOptions.get(durationMode)??0;
const reduced=durationMode==='smoke-32'||durationMode==='steady-32';
const fullPublicWaves=fullPublicBaseline||recoverFull||Boolean(durationMode&&durationMode!=='smoke');
const smallPublicWaves=process.env.SNAKE_NATIVE_LOAD_PUBLIC_WAVES==='1';
assert.ok([singleCapacity,fullPublicBaseline,recoverFull,smallPublicWaves,durationMode].filter(Boolean).length<=1,'fixture modes cannot be combined');
const capacity=singleCapacity||fullPublicWaves,publicWaves=smallPublicWaves||fullPublicWaves||durationMs>0;
const timing=process.env.SNAKE_NATIVE_LOAD_TIMING==='1',bandwidth=process.env.SNAKE_NATIVE_LOAD_TRAFFIC==='1';
const timingDirectory=process.env.SNAKE_NATIVE_TIMING_DIR;
assert.ok(!timingDirectory||timing,'timing output requires SNAKE_NATIVE_LOAD_TIMING=1');
assert.ok(!fullPublicWaves||timingDirectory,'full public waves require verified streamed timing evidence');
assert.ok(!durationMs||timing&&timingDirectory&&!bandwidth,'duration diagnostics require disk timing; omit accumulating traffic observer');
assert.ok(!durationMs||Date.now()%86_400_000+durationMs+600_000<86_400_000,'duration diagnostic must stay inside one UTC day');
const ROOM_COUNT=reduced?4:capacity?16:3,SEATS=capacity?8:4,WAVES=fullPublicWaves?6:singleCapacity?1:smallPublicWaves?12:3,ACTORS=ROOM_COUNT*SEATS;
const startBalance=publicWaves?0:100;
const paidWaves=publicWaves?5:WAVES;
const historyLimit=20;
const visibleHistory=wave=>Math.min(wave,historyLimit);
const sideSessionWaves=new Map(fullPublicWaves?[[2,0],[4,64],[6,112]]:[[2,0],[4,4],[7,8],[10,1]]);
const recoveryActors=new Map([[2,[8,17,48,57]],[4,[0,41,88,105]],[6,[16,33,96,121]]]);
const syntheticPassword='disposable-local-timed-load-smoke-only';
const signedCount=capacity?ROOM_COUNT:ACTORS,paidPerMatch=capacity?1:SEATS;
const withProtocol={'X-Snake-Protocol':'1'};
const array=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
const payloadLimit=64*1024;
const fine=()=>performance.now();
const check=(r,status,name)=>{
 assert.equal(r.status,status,name+' HTTP status');
 return r.data;
};
const observed=(ms)=>Math.round(ms*100)/100;

async function waitFor(probe,label,timeout=5000){
 const deadline=fine()+timeout;
 while(fine()<deadline){
  const out=await probe();
  if(out)return out;
  await delay(20);
 }
 assert.fail(label+' timeout');
}

function cookieJar(){
 const jar=new Map();
 return {
  update(headers){
   for(const set of headers['set-cookie']??[]){
    const [pair,...attrs]=set.split(';');
    const key=pair.slice(0,pair.indexOf('='));
    const path=attrs.find(attr=>attr.trim().startsWith('Path='))?.trim().slice(5)??'/';
    if(key)jar.set(key,{pair,path});
   }
  },
  value(route){
   return [...jar.values()].filter(c=>c.path==='/'||route===c.path||route.startsWith(c.path+'/')).map(c=>c.pair).join('; ');
  }
 };
}
function prepareTransport(origin,ca){
 const url=new URL(origin);
 assert.equal(url.origin,origin);
 assert.equal(url.protocol,'https:');assert.equal(url.hostname,'127.0.0.1');assert.ok(url.port);
 assert.match(ca,/^-----BEGIN CERTIFICATE-----/);
 const agent=new Agent({ca,maxSockets:capacity?192:32,maxTotalSockets:capacity?208:48,keepAlive:true});
 function exchange(path,{body,form,cookies,headers={},stream=false}={}){
  assert.match(path,/^\/(?:[A-Za-z0-9_/-]+)?$/);
  const bytes=typeof form==='object'?new URLSearchParams(form).toString():body===undefined?undefined:JSON.stringify(body);
  const cookie=cookies?.value(path);
  const start=fine();
  return new Promise((resolve,reject)=>{
   const q=request(url.origin+path,{agent,method:bytes===undefined?'GET':'POST',
    headers:{Origin:url.origin,...(cookie?{Cookie:cookie}:{}),...headers,
     ...(bytes===undefined?{}:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json','Content-Length':Buffer.byteLength(bytes)})}},
    async res=>{
     q.setTimeout(0);
     cookies?.update(res.headers);
     if(stream){resolve({status:res.statusCode,res});return;}
     res.setTimeout(4500,()=>res.destroy(Error('response_timeout')));
     try{
      const data=[];let total=0;
      for await(const b of res){
       total+=b.length;if(total>payloadLimit)throw Error('response_limit');data.push(b);
      }
      const raw=Buffer.concat(data).toString('utf8');
      resolve({status:res.statusCode,data:raw&&res.headers['content-type']?.startsWith('application/json')?JSON.parse(raw):null,
       elapsed:fine()-start});
     }catch(e){reject(e);}
    });
   q.on('error',reject);q.setTimeout(4500,()=>q.destroy(Error('request_timeout')));q.end(bytes);
  });
 }
 return {exchange,cleanup:()=>agent.destroy()};
}

class Actor{
 constructor(transport,index){
  this.transport=transport;this.cookies=cookieJar();this.index=index;this.next=0;
  this.signed=!capacity||index%SEATS===0;
  this.traffic=bandwidth?makeReceivedSnapshotMeter():null;
  this.rounds=new Map();this.failure=null;this.controls=[];this.heartbeat=0;
 }
 auth(headers={}){
  if(this.token)return {...headers,Authorization:'Bearer '+this.token};
  return headers;
 }
 async call(path,opts={}){
  return this.transport.exchange(path,{cookies:this.cookies,...opts,headers:this.auth(opts.headers)});
 }
 async sign(accessCode){
  check(await this.call('/access',{form:{code:accessCode}}),303,'game gate');
  if(!this.signed)return;
  this.name='OwnedLoadSmoke'+this.index;
  const account=check(await this.call('/api/account/register',{body:{username:this.name,password:syntheticPassword}}),201,'account create');
  assert.equal(account.balance,startBalance);
  if(publicWaves)assert.deepEqual(account.earningRules,{mode:'timed',maxPerMatch:10,maxPerUtcDay:50});
 }
 async enter(code,arena){
  const nick='Fixture player '+this.index;
  const join=check(await this.call('/room',{headers:withProtocol,body:code?{code,nick}:{mode:'timed',arena,nick}}),201,'ordinary room admission');
  assert.match(join.room,/^[A-HJ-NP-Z2-9]{6}$/u);
  assert.match(join.id,/^[A-Za-z0-9_-]{12}$/u);
  assert.match(join.token,/^[A-Za-z0-9_-]{32}$/u);
  this.arena=join.arena;this.token=join.token;this.id=join.id;this.room=join.room;this.path='/room/'+join.room;
  this.next=join.seq;
  return join.room;
 }
 async subscribe(){
  const {status,res}=await this.call(this.path+'/stream',{stream:true});
  assert.equal(status,200,'SSE attached');
  this.res=res;let text='';
  const current=()=>!this.closing&&this.res===res;
  res.setEncoding('utf8');
  res.on('error',()=>{if(current())this.failure='stream_error';});
  res.on('end',()=>{if(current())this.failure='stream_end';});
  res.on('data',chunk=>{
   if(!current())return;
   try{
    text+=chunk;
    for(let i;(i=text.indexOf('\n\n'))>=0;){
     const packet=text.slice(0,i);text=text.slice(i+2);
     const [event,data]=packet.split('\n',2);
     if(!event?.startsWith('event: ')||!data?.startsWith('data: '))continue;
     const v=JSON.parse(data.slice(6));
     if(event==='event: heartbeat'){
      void this.call(this.path+'/heartbeat',{body:{proof:v.proof}}).then(r=>{
       if(!current())return;
       if(r.status===200)this.heartbeat++;
       else this.failure='heartbeat_status_'+r.status;
      },()=>{if(current())this.failure='heartbeat_connection';});
     }
     if(event!=='event: snapshot'||!v.round)continue;
     const round=v.round.number;
     if(this.traffic)this.traffic.record({wave:round,phase:v.round.phase,at:fine(),bytes:ssePacketBodyBytes(packet)});
     if(!this.rounds.has(round))this.rounds.set(round,{seen:0});
     const m=this.rounds.get(round);m.seen++;
     if(v.round.phase==='active'){
      m.last=v;m.activeAt=fine();m.activeTick=v.tick;
      for(const row of this.controls){
       if(row.wave===round&&row.ack===undefined&&v.players.find(q=>q.id===this.id)?.ack===row.seq)row.ack=fine()-row.start;
      }
     }else if(v.round.phase==='finished'&&!m.final){m.final=v.round;m.finalAt=fine();}
    }
    if(text.length>payloadLimit)throw Error('sse_limit');
   }catch{this.failure='invalid_sse';}
  });
 }
 health(){if(this.failure)assert.fail('actor link '+this.failure);}
 async waveInput(wave){
  await waitFor(()=>{this.health();const a=this.rounds.get(wave)?.last;
   return a?.players.find(p=>p.id===this.id)?.alive&&a;},'active own-seat snapshot');
  const a=this.rounds.get(wave), own=a.last.players.find(p=>p.id===this.id);
  const row={seq:++this.next,wave,start:fine()};
  this.controls.push(row);
  const r=await this.call(this.path+'/input',{body:{seq:row.seq,angle:own.heading,boost:false}});
  const val=check(r,200,'active input');
  assert.equal(val.seq,row.seq,'HTTP ACK exact seq');
  row.request=r.elapsed;
  return row;
 }
 async recoverDuring(wave){
  const before=this.rounds.get(wave);
  assert.ok(before?.last&&before.last.players.some(p=>p.id===this.id&&p.alive));
  const tick=before.activeTick,previous=this.token;
  const oldStream=this.res;this.res=null;oldStream.destroy();
  await delay(180);
  const resumed=check(await this.call(this.path+'/resume',{body:{id:this.id}}),200,'restore live seat');
  assert.equal(resumed.id,this.id);assert.equal(resumed.room,this.room);assert.equal(resumed.arena,this.arena);
  assert.notEqual(resumed.token,previous);
  assert.ok(resumed.seq>=this.next);
  this.next=resumed.seq;this.token=resumed.token;
  await this.subscribe();
  await waitFor(()=>{this.health();const live=this.rounds.get(wave);
   return live?.activeTick>tick&&live.last.players.some(p=>p.id===this.id&&p.alive);},'resumed live authoritative view',3000);
  return this.waveInput(wave);
 }
 async verifyWallet(wave){
  await waitFor(async()=>{
   const r=await this.call('/api/account/me');
   if(!this.signed){assert.equal(r.status,401);return true;}
   if(r.status!==200)assert.fail('wallet HTTP '+r.status);
   const p=r.data;
   // A capped settlement updates history without moving the wallet.
   if(p.balance!==startBalance+10*Math.min(wave,paidWaves)||p.recentMatches.length<visibleHistory(wave))return false;
   assert.equal(p.recentMatches.length,visibleHistory(wave));
   const zeroCount=Math.min(visibleHistory(wave),Math.max(0,wave-paidWaves));
   assert.ok(p.recentMatches.slice(0,zeroCount).every(x=>x.coins===0&&x.reason==='daily_cap'));
   assert.ok(p.recentMatches.slice(zeroCount).every(x=>x.coins===10));
   return true;
  },'exact paid wallet');
 }
 async verifySideSession(accessCode,wave){
  const cookies=cookieJar();
  const call=(path,options={})=>this.transport.exchange(path,{cookies,...options});
  check(await call('/access',{form:{code:accessCode}}),303,'new session gate');
  const login=check(await call('/api/account/login',{body:{username:this.name,password:syntheticPassword}}),200,'new session login');
  const expected=startBalance+10*Math.min(wave-1,paidWaves);
  assert.equal(login.balance,expected);
  assert.equal(login.recentMatches.length,visibleHistory(wave-1));
  check(await call('/api/account/logout',{body:{}}),200,'new session logout');
  assert.equal((await call('/api/account/me')).status,401,'new session closed');
  const original=check(await this.call('/api/account/me'),200,'original session still valid');
  assert.equal(original.balance,expected);
  assert.equal(original.recentMatches.length,visibleHistory(wave-1));
  assert.ok(this.rounds.get(wave)?.last&&!this.rounds.get(wave)?.final,'side session during active wave');
 }
 close(){this.closing=true;this.res?.destroy();}
}

// Inspect those records after an interrupted run. Never write fixture
// configuration, child stderr contents, requests or match payloads here.
function openDurationWitness(){
 if(!durationMs)return ()=>{};
 const dir=realpathSync(timingDirectory),info=statSync(dir);
 assert.ok(dir===timingDirectory&&info.isDirectory()&&(info.mode&0o077)===0&&
  info.uid===process.getuid(),'duration witness requires the private timing directory');
 const name=join(dir,'duration-witness.ndjson');
 closeSync(openSync(name,'wx',0o600));
 return (event,data={})=>appendFileSync(name,JSON.stringify({event,utc:new Date().toISOString(),...data})+'\n',{flush:true});
}

function fixture(spool,witness){
 const p=spawn(process.execPath,[fileURLToPath(new URL('./fixture.mjs',import.meta.url)),durationMode?'owned-duration-'+durationMode:fullPublicWaves?'owned-load-128-public-waves':singleCapacity?'owned-load-128-calibration':smallPublicWaves?'owned-load-public-waves':'owned-load-smoke',...(timing?['owned-timing-trace']:[])],{
  stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',TZ:'UTC'}});
 let errorBytes=0,terminal=false;
 p.stderr.on('data',b=>{errorBytes+=b.length;});
 p.on('error',()=>{terminal=true;witness('fixture-spawn-error');});
 const exited=once(p,'exit').then(([code,signal])=>{terminal=true;witness('fixture-exit',{code,signal,errorBytes});return {code,signal};});
 const lines=createInterface({input:p.stdout,crlfDelay:Infinity});
 let config=null,audit=null,parseError=null,trace;
 const resourceSamples=[];
 const collector=timing?makeTimingPageCollector(spool?{onRows:spool.append}:{}):null;
 lines.on('line',line=>{
  if(parseError)return;
  try{
   if(line.length>32768)throw Error('native_fixture_line_bound');
   const row=JSON.parse(line);
   if(!config){if(!row?.origin)throw Error('native_fixture_config');config=row;return;}
   if(row.kind==='resourceSample'&&durationMs&&!trace&&!audit&&Object.keys(row).length===2){
    const sample=row.sample;
    if(!Array.isArray(sample)||sample.length!==9||sample.some(x=>!Number.isSafeInteger(x)||x<0)||
       resourceSamples.length>=1600||sample[0]<=(resourceSamples.at(-1)?.[0]??-1))throw Error('invalid_resource_sample');
    resourceSamples.push(sample);witness('resource-sample',{sample});return;
   }
   if(row.kind==='timingPage'&&collector&&!trace&&!audit&&Object.keys(row).length===2){collector.append(row.page);return;}
   if(row.kind==='timingEnd'&&collector&&!trace&&!audit&&Object.keys(row).length===2){trace=collector.finish(row.lastProduced);return;}
   if(row.kind==='audit'&&!audit&&Boolean(trace)===timing&&Object.keys(row).length===2){audit=row.result;return;}
   throw Error('native_fixture_unexpected_output');
  }catch(error){parseError=error;}
 });
 const read=async value=>{
  await waitFor(()=>value()||parseError||terminal,'native fixture pipe',8000);
  if(parseError)throw parseError;
  assert.ok(value(), 'native fixture output missing (stderr bytes '+errorBytes+')');
  return value();
 };
 return {
  config:()=>read(()=>config),
  end:async()=>{
   if(!terminal)p.stdin.end('audit\n');
   const r=await read(()=>audit);
   assert.deepEqual(await exited,{code:0,signal:null},'native exit');
   if(parseError)throw parseError;
   return {...r,timing:trace,resourceSamples};
  },
  cleanup:async()=>{
   if(terminal){lines.close();return;}
   p.kill('SIGTERM');
   const stopped=await Promise.race([exited,delay(7500,null,{ref:false})]);
   lines.close();
   assert.ok(stopped,'owned fixture did not stop by its cleanup deadline');
  }
 };
}

test(durationMode?'owned local duration diagnostic '+durationMode:fullPublicWaves?'owned native public-v1 16×8 × 6 waves, not reference SLA':singleCapacity?'owned native 16×8 functional calibration, not reference SLA':smallPublicWaves?'signed native public-v1 3 rooms × 4 seats × 12 UTC-capped waves':'short signed native Postgres 3 rooms × 4 seats × 3 ordinary waves', {timeout:durationMs?durationMs+410_000:fullPublicWaves?380_000:singleCapacity?250_000:smallPublicWaves?110_000:45_000},async t=>{
 const spool=timingDirectory?makeTimingSpool(timingDirectory,{rooms:ROOM_COUNT,seats:ACTORS}):null;
 t.after(()=>spool?.abort());
 const witness=openDurationWitness();
 witness('runner-start',{mode:durationMode});
 const lab=fixture(spool,witness);
 t.after(()=>lab.cleanup());
 const cfg=await lab.config();
 witness('fixture-ready');
 const transport=prepareTransport(cfg.origin,cfg.ca);
 const actor=array(ACTORS,i=>new Actor(transport,i));
 const rooms=array(ROOM_COUNT,i=>actor.slice(i*SEATS,(i+1)*SEATS));
 const rounds=[];
 t.after(()=>{for(const a of actor)a.close();transport.cleanup();});
 for(const a of actor)await a.sign(cfg.accessCode);
 for(let i=0;i<rooms.length;i++){
  // Preserve the real single-IP guard. With eight admissions per room, a
  // new group of four rooms starts after the 60 s join window has elapsed.
  // Existing network streams stay connected and acknowledge heartbeats.
  if(capacity&&i>0&&i%4===0)await delay(61_000);
  const room=rooms[i],code=await room[0].enter(null,i%2?'ice':'night');
  for(const a of room.slice(1))assert.equal(await a.enter(code),code);
  await Promise.all(room.map(a=>a.subscribe()));
  await waitFor(()=>room.every(a=>a.rounds.size>0),'first subscribed snapshot');
 }
 assert.equal(new Set(rooms.map(r=>r[0].room)).size,ROOM_COUNT);
 witness('enrolled',{rooms:ROOM_COUNT,seats:ACTORS});
 if(fullPublicWaves)assert.ok(Date.now()%86_400_000<86_280_000,'full public waves must stay within one UTC day');
 const loadStarted=fine();
 let actualWaves=0;
 for(let w=1;durationMs?fine()-loadStarted<durationMs:w<=WAVES;w++){
  actualWaves=w;
  const startAt=fine(), initiators=rooms.map(room=>room[0]);
  const starts=await Promise.all(initiators.map(a=>a.call(a.path+'/start-round',{body:{},headers:withProtocol})));
  for(const r of starts)assert.equal(check(r,200,'ordinary round start').round.number,w);
  const activeInputs=await Promise.all(actor.map(a=>a.waveInput(w)));
  const duplicate=await Promise.all(initiators.map(a=>a.call(a.path+'/start-round',{body:{},headers:withProtocol})));
  for(const r of duplicate)assert.equal(check(r,409,'duplicate active start').error,'round_already_started');
  const sampleMarks=[];
  for(let n=0;n<3;n++){
   const snapshot=await waitFor(()=>{
    const at=fine();
    const seen=actor.map(a=>{a.health();return a.rounds.get(w);});
    if(seen.some((f,i)=>!f?.last||at-f.activeAt>280||
        f.last.players.length!==SEATS||(n>0&&f.seen<=sampleMarks[n-1][i])))return null;
    return seen.map(f=>f.seen);
   },'fresh full-roster overlap',capacity?4000:1800);
   sampleMarks.push(snapshot);
   if(n<2)await delay(80);
  }
  await waitFor(()=>{for(const a of actor)a.health();return activeInputs.every(x=>Number.isFinite(x.ack));},'exact SSE input ACK');
  const recovery=durationMode&&(w===2||w%10===0)?
   [rooms[w%ROOM_COUNT],rooms[(w+1)%ROOM_COUNT]].flatMap((r,i)=>{
    const choice=(i===0?r:r.slice(1)).find(a=>a.rounds.get(w)?.last?.players.some(p=>p.id===a.id&&p.alive));
    return choice?[choice]:[];
   }):recoverFull&&recoveryActors.has(w)?recoveryActors.get(w).map(i=>actor[i]):[];
  assert.ok(!recovery.length||new Set(recovery.map(a=>a.room)).size===recovery.length);
  const recovered=await Promise.all(recovery.map(a=>a.recoverDuring(w)));
  if(recovered.length)await waitFor(()=>{
   for(const a of actor)a.health();return recovered.every(x=>Number.isFinite(x.ack));
  },'exact SSE input ACK after controller resume',4000);
  const sideSessionChecked=durationMode?w===2||w%10===0:publicWaves&&sideSessionWaves.has(w);
  if(sideSessionChecked)await actor[durationMode?(w%ROOM_COUNT)*SEATS:sideSessionWaves.get(w)].verifySideSession(cfg.accessCode,w);
  await waitFor(()=>{for(const a of actor)a.health();return actor.every(a=>a.rounds.get(w)?.final);},'canonical final',capacity?16000:7000);
  for(const room of rooms){
   const canonical=room[0].rounds.get(w).final;
   assert.equal(canonical.ranking.length,SEATS);
   assert.deepEqual(canonical.ranking.map(x=>x.id).sort(),room.map(a=>a.id).sort());
   for(const a of room)assert.deepEqual(a.rounds.get(w).final,canonical);
  }
  const walletMs=await Promise.all(actor.map(async a=>{
   const finalAt=a.rounds.get(w).finalAt;
   await a.verifyWallet(w);return a.signed?Math.round(fine()-finalAt):null;
  }));
  rounds.push({wave:w,freshRosterSamples:sampleMarks.length,exactInputAcks:activeInputs.length,
   ...(durationMode?{recovered:recovered.length,ackP95Ms:observed(percentile(activeInputs.map(x=>x.ack),.95)),
     walletVisibleFromObservedFinalP95Ms:percentile(walletMs.filter(Number.isFinite),.95)}:{}),
   ...(recoverFull?{resumedOriginalSeats:recovered.length,postResumeExactAcks:recovered.length,
     signedResumes:recovery.filter(a=>a.signed).length}:{}),
   ...(publicWaves?{sideSessionChecked,capped:w>paidWaves?signedCount:0}:{}),
   finals:ROOM_COUNT,wallets:signedCount,guestWalletRefusals:ACTORS-signedCount,shortElapsedMs:observed(fine()-startAt)});
  if(durationMode)for(const a of actor){a.controls.length=0;for(const old of a.rounds.keys())if(old<w)a.rounds.delete(old);}
 }
 const workloadMs=Math.round(fine()-loadStarted),actualPaid=Math.min(actualWaves,paidWaves);
 if(durationMode)assert.ok(workloadMs>=durationMs&&actualWaves>=2);
 for(const a of actor){a.health();assert.ok(a.heartbeat>0);a.close();}
 transport.cleanup();
 const {timing:trace,resourceSamples,...audit}=await lab.end();
 assert.equal(Boolean(trace),timing);
 if(durationMode)assert.ok(resourceSamples.length>=3&&!resourceSamples.some(x=>x[7]>ROOM_COUNT),'resource and pending observations');
 assert.deepEqual(audit,{balances:Array(signedCount).fill(startBalance+10*actualPaid),ledger:signedCount*actualPaid,finals:ROOM_COUNT*actualWaves,
  pending:0,outcomes:signedCount*actualPaid,paid_per_match:Array(ROOM_COUNT*actualPaid).fill(paidPerMatch),paid_per_player:Array(signedCount).fill(actualPaid),
  ...(publicWaves?{capped:signedCount*(actualWaves-actualPaid),earned_days:1,sessions:signedCount,zero_starts:signedCount}:{})});
 const source=Object.fromEntries(await Promise.all(
  ['server.mjs','online/server.mjs','staging/persistent-lab.mjs','accounts/postgres-lab/postgres-accounts.mjs'].map(async p=>
    [p,createHash('sha256').update(await readFile(new URL('../../'+p,import.meta.url))).digest('hex')])
 ));
 let data;
 if(timing){
  assert.equal(trace.dropped,0);
  if(spool){
   const counts=spool.summary();
   assert.ok(counts.rows>60&&counts.fullTopology>=(fullPublicWaves?150:25));
   assert.equal(trace.lastProduced,counts.rows);
   assert.ok(trace.pages>=3&&trace.pages===counts.pages);
   data={fields:traceFields,total:counts.rows,fullTopology:counts.fullTopology,
    dropped:trace.dropped,pages:trace.pages,lastProduced:trace.lastProduced};
  }else{
   assert.ok(trace.samples.length>60);
   assert.ok(trace.pages>=3&&trace.lastProduced===trace.samples.length);
   const active=trace.samples.filter(row=>row[7]===ROOM_COUNT&&row[8]===ACTORS);
   assert.ok(active.length>=25,'seconds of complete active topology');
   assert.ok(active.every(row=>row[4]>0&&row[5]>0&&row[6]>0),'all timing partitions have samples under full active topology');
   const percentile=(i,q)=>{const a=active.map(row=>row[i]).sort((a,b)=>a-b);return a[Math.ceil(a.length*q)-1];};
   data={fields:traceFields,total:trace.samples.length,fullTopology:active.length,dropped:trace.dropped,
    pages:trace.pages,lastProduced:trace.lastProduced,
    p95Us:Array.from({length:5},(_,i)=>percentile(i+2,.95)),
    p99Us:Array.from({length:5},(_,i)=>percentile(i+2,.99))};
   // Separate machine-readable bounded proof. The payload is numeric only.
   console.log(JSON.stringify({ownedTimingRaw:trace.samples}));
  }
 }
 let recipientTraffic;
 if(bandwidth){
  const perClient=actor.map(a=>{
   const measurement=a.traffic.report();
   assert.equal(measurement.length,WAVES);
   assert.ok(measurement.every(w=>w.activeSnapshotCount>25&&w.bytesPerSecond.length>0&&w.frameP95>0));
   return {arena:a.arena,measurement,p95:percentile(measurement.flatMap(w=>w.bytesPerSecond),.95)};
  });
  const grouped={};
  for(const arena of ['night','ice']){
   const group=perClient.filter(row=>row.arena===arena);
   assert.ok(group.length>0);
   grouped[arena]={clients:group.length,fullOneSecondWindows:group.reduce((n,row)=>n+row.measurement.flatMap(w=>w.bytesPerSecond).length,0),
    medianOfClientP95BytesPerSecond:percentile(group.map(row=>row.p95),.5),
    maxClientP95BytesPerSecond:Math.max(...group.map(row=>row.p95)),
    maxClientWaveFrameP95Bytes:Math.max(...group.flatMap(row=>row.measurement.map(w=>w.frameP95)))};
  }
  recipientTraffic={scope:'received complete active ordinary SSE snapshot bytes only',byArena:grouped};
  console.log(JSON.stringify({ownedTrafficRaw:perClient}));
 }
 if(spool){
  const proven=spool.publish(trace);
  const reopened=await verifyTimingSpool(timingDirectory);
  const {fullTopology,...verified}=proven;
  assert.deepEqual(reopened,verified,'timing artifact reopens with exact row count and trace hash');
  data.artifact=proven;
 }
 witness('audit-verified');
 console.log(JSON.stringify({scope:'functional calibration only; not capacity/SLA',topology:[ROOM_COUNT,SEATS,actualWaves],
  ...(durationMode?{duration:{mode:durationMode,targetMs:durationMs,workloadMs,host:'unreserved loopback; not reference acceptance',
   resourceFields:['elapsedMs','rssBytes','heapUsedBytes','externalBytes','arrayBufferBytes','eventLoopP95Us','eventLoopP99Us','pendingReceipts','activeMatches'],
   samples:resourceSamples,ackP95ByWaveMs:rounds.map(r=>r.ackP95Ms),successfulResumes:rounds.reduce((n,r)=>n+r.recovered,0),
   unexpectedDisconnects:0,unsettledReceipts:audit.pending}}:{}),signed:signedCount,guests:ACTORS-signedCount,
  rounds,...(data?{timing:data}:{}),...(recipientTraffic?{recipientTraffic}:{}),audit:{settled:audit.finals,paid:audit.ledger,outcomes:audit.outcomes,pending:audit.pending,...(publicWaves?{capped:audit.capped,
    earnedDays:audit.earned_days,retainedSessions:audit.sessions,zeroStarts:audit.zero_starts}:{})},source}));
});
