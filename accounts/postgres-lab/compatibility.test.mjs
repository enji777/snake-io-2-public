import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {makeUnifiedServer} from '../../server.mjs';
import {makePostgresAccounts} from './postgres-accounts.mjs';

// Every database and profile in this test is disposable and loopback-only.
async function localDatabase(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-compat-'));
 const probe=createServer().listen(0,'127.0.0.1');
 await once(probe,'listening');
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const ownerPassword=randomBytes(24).toString('hex');
 const runtimePassword=randomBytes(24).toString('hex');
 const pg=new EmbeddedPostgres({
  databaseDir:join(directory,'db'),user:'snakeqa',password:ownerPassword,port,
  persistent:true,authMethod:'scram-sha-256',
  initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
   '-c','fsync=on','-c','synchronous_commit=on'],
  onLog:()=>{},onError:console.error
 });
 let started=false,owner;
 t.after(async()=>{
  try{if(owner)await owner.end();}
  finally{
   try{if(started)await pg.stop();}
   finally{await rm(directory,{force:true,recursive:true});}
  }
 });
 await pg.initialise();await pg.start();started=true;
 owner=pg.getPgClient('postgres','127.0.0.1');await owner.connect();
 await owner.query("SET statement_timeout='5s'");
 for(const name of ['schema.sql','account-schema.sql'])
  await owner.query(await readFile(new URL(name,import.meta.url),'utf8'));
 await owner.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+runtimePassword+"'");
 await owner.query(await readFile(new URL('runtime-grants.sql',import.meta.url),'utf8'));
 return {owner,accounts:()=>makePostgresAccounts(new Pool({
  host:'127.0.0.1',port,user:'snake_runtime',password:runtimePassword,database:'postgres',
  max:5,statement_timeout:5000,connectionTimeoutMillis:4000
 }))};
}

function snapshots(response){
 assert.equal(response.status,200);
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffered='';
 return {
  close:()=>reader.cancel(),
  async until(predicate){
   for(;;){
    const end=buffered.indexOf('\n\n');
    if(end<0){
     const {value,done}=await reader.read();assert.ok(!done,'snapshot stream closed too early');
     buffered+=decoder.decode(value,{stream:true});continue;
    }
    const event=buffered.slice(0,end);buffered=buffered.slice(end+2);
    if(!event.startsWith('event: snapshot\ndata: '))continue;
    const frame=JSON.parse(event.slice(event.indexOf('\ndata: ')+7));
    if(predicate(frame))return frame;
   }
  }
 };
}

test('PostgreSQL quick matches stay unpaid with real account cookies, reconnects and owned skins',async t=>{
 const lab=await localDatabase(t),errors=[];
 const app=makeUnifiedServer({accounts:lab.accounts(),roundOptions:{seconds:.4,countdown:.15},
  onError:error=>errors.push(error.message)});
 app.listen(0,'127.0.0.1');await once(app,'listening');
 const base='http://127.0.0.1:'+app.address().port;
 const http=(path,{cookie,token,data,method=data===undefined?'GET':'POST'}={})=>fetch(base+path,{
  method,signal:AbortSignal.timeout(6000),
  headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),
   ...(data===undefined?{}:{'content-type':'application/json'})},
  body:data===undefined?undefined:JSON.stringify(data)
 });
 const profile=async user=>{
  const response=await http('/api/account/me',{cookie:user.cookie});
  assert.equal(response.status,200);return response.json();
 };
 const enter=async(user,data)=>{
  const response=await http('/room',{cookie:user.cookie,data});
  assert.equal(response.status,201);return response.json();
 };
 const stream=async seat=>snapshots(await http('/room/'+seat.room+'/stream',{token:seat.token}));
 const streams=[];
 try{
  const register=async username=>{
   const response=await http('/api/account/register',{data:{username,password:'synthetic-compat-password-376'}});
   assert.equal(response.status,201);
   return {cookie:response.headers.get('set-cookie').split(';',1)[0],...(await response.json())};
  };
  const alice=await register('Quick_Alice'),bob=await register('Quick_Bob');
  assert.equal((await http('/api/account/buy',{cookie:alice.cookie,data:{itemId:'mint',requestId:'quick-skin-purchase-001'}})).status,200);
  assert.equal((await http('/api/account/equip',{cookie:alice.cookie,data:{itemId:'mint'}})).status,200);
  const [a,b]=await Promise.all([
   enter(alice,{nick:'Mint',arena:'ice',mode:'quick',userId:alice.id,skin:'nebula'}),
   enter(bob,{nick:'Guest mode',arena:'ice',mode:'quick',userId:bob.id})
  ]);
  assert.equal(a.room,b.room);assert.equal(a.quick,true);assert.equal(b.quick,true);
  const sa=await stream(a),sb=await stream(b);streams.push(sa,sb);
  const [active]=await Promise.all([
   sa.until(frame=>frame.round?.phase==='active'),
   sb.until(frame=>frame.round?.phase==='active')
  ]);
  assert.equal(active.players.find(player=>player.id===a.id).skin,'mint');
  await Promise.all([sa.close(),sb.close()]);
  // The simulation must finish while both streams are absent.
  await delay(700);
  const ra=await stream(a),rb=await stream(b);streams.push(ra,rb);
  const [fa,fb]=await Promise.all([
   ra.until(frame=>frame.round?.phase==='finished'),
   rb.until(frame=>frame.round?.phase==='finished')
  ]);
  assert.deepEqual(fa.round.ranking,fb.round.ranking);
  await Promise.all([ra.close(),rb.close()]);
  const [ap,bp]=await Promise.all([profile(alice),profile(bob)]);
  assert.equal(ap.balance,40);assert.equal(bp.balance,100);
  assert.deepEqual(ap.recentMatches,[]);assert.deepEqual(bp.recentMatches,[]);
  const unpaid=await lab.owner.query(`SELECT
   (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
   (SELECT count(*)::int FROM snake_lab.match_ledger) AS credits,
   (SELECT count(*)::int FROM snake_lab.match_history) AS history`);
  assert.deepEqual(unpaid.rows,[{receipts:0,credits:0,history:0}]);
  // The exclusion is specific to guest modes: a regular signed-in timed match pays.
  const paidA=await enter(alice,{nick:'Paid one',arena:'night',mode:'timed'});
  const paidB=await enter(bob,{nick:'Paid two',code:paidA.room});
  const pa=await stream(paidA),pb=await stream(paidB);streams.push(pa,pb);
  const started=await http('/room/'+paidA.room+'/start-round',{method:'POST',token:paidA.token});
  assert.equal(started.status,200);
  await Promise.all([
   pa.until(frame=>frame.round?.phase==='finished'),
   pb.until(frame=>frame.round?.phase==='finished')
  ]);
  await Promise.all([pa.close(),pb.close()]);
  let finalA,finalB;
  for(let i=0;i<60;i++){
   [finalA,finalB]=await Promise.all([profile(alice),profile(bob)]);
   if(finalA.balance===50&&finalB.balance===110)break;
   await delay(50);
  }
  assert.equal(finalA.balance,50);assert.equal(finalB.balance,110);
  assert.equal(finalA.recentMatches.length,1);assert.equal(finalB.recentMatches.length,1);
  const paid=await lab.owner.query(`SELECT
   (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
   (SELECT count(*)::int FROM snake_lab.match_ledger) AS credits,
   (SELECT count(*)::int FROM snake_lab.match_history) AS history`);
  assert.deepEqual(paid.rows,[{receipts:1,credits:2,history:2}]);
  assert.deepEqual(errors,[]);
 }finally{
  await Promise.allSettled(streams.map(s=>s.close()));
  await app.stop();
 }
});
