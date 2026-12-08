import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAccounts} from './accounts.mjs';

test('private pending final marks only its persisted payout retry, then drops the marker after one +10', {timeout:8000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-payout-delay-'));
  const dbPath=join(dir,'fixture.sqlite');
  const errors=[];
  let now=Date.UTC(2026,0,1);
  const accounts=createAccounts({dbPath,durableSimulation:true,now:()=>now,onError:e=>errors.push(e.message)});
  const http=createServer(async (req,res)=>{
    if(!await accounts.handle(req,res)){res.writeHead(404);res.end();}
  });
  t.after(async()=>{
    await new Promise(resolve=>http.close(resolve));
    accounts.close();await rm(dir,{recursive:true,force:true});
  });
  http.listen(0,'127.0.0.1');await once(http,'listening');
  const route=async(path,{cookie,body}={})=>{
    const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/account/'+path,{
      method:body?'POST':'GET',signal:AbortSignal.timeout(3000),
      headers:{...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    });
    return {code:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';',1)[0]};
  };
  const register=async username=>{
    const reply=await route('register',{body:{username,password:randomUUID()}});
    assert.equal(reply.code,201);
    return {id:reply.body.id,cookie:reply.cookie};
  };
  const read=async(account,path='me')=>{
    const reply=await route(path,{cookie:account.cookie});
    assert.equal(reply.code,200);
    return reply.body;
  };
  const sql=(fn,readOnly=true)=>{
    const db=new DatabaseSync(dbPath,{readOnly});
    try{return fn(db);}finally{db.close();}
  };
  const outbox=matchId=>sql(db=>db.prepare('SELECT attempts,retry_at FROM match_outbox WHERE id=?').get(matchId));
  const owner=await register('Retry_Fixture_Owner'),other=await register('Retry_Fixture_Other');
  const matchId='a-retry-fixture-final', freshId='b-fresh-fixture-final', abortedId='c-aborted-fixture';
  const descriptor=(matchId,account,seat,arena='ice')=>({
    matchId,room:'RETRY7',round:1,arena,seed:19,rulesVersion:'fixture-v1',
    roster:[{seat,account:account.id}]
  });
  const putFinal=(matchId,account,seat,arena='ice')=>{
    accounts.beginTimedMatch(descriptor(matchId,account,seat,arena));
    accounts.commitTimedFinal({matchId,arena,cause:'time',
      ranking:[{id:seat,nick:'Fixture',score:4,rank:1}],awards:[{userId:account.id,coins:10,seat}]});
  };
  putFinal(matchId,owner,'seat-owner');
  putFinal(freshId,other,'seat-other','night');
  accounts.beginTimedMatch(descriptor(abortedId,owner,'seat-abort','night'));
  assert.equal(accounts.abortTimedStart(abortedId),1);
  const safeFinal={arena:'ice',startedAt:now,state:'final',score:4,rank:1,players:1};
  const safeAborted={arena:'night',startedAt:now,state:'aborted',reason:'roster_changed'};
  const otherFinal={...safeFinal,arena:'night'};
  const queued={id:matchId,...safeFinal,round:1,cause:'time',payout:{state:'queued'}};
  assert.equal(outbox(matchId).attempts,0);
  assert.deepEqual((await read(owner)).pendingMatches,[safeAborted,safeFinal]);
  assert.deepEqual((await read(other)).pendingMatches,[otherFinal]);
  const noHistory={matches:[],nextCursor:null};
  assert.deepEqual(await read(owner,'history'),noHistory);
  assert.deepEqual(await read(other,'history'),noHistory);
  assert.equal((await route('me')).code,401);

  sql(db=>db.exec(`
    CREATE TRIGGER fixture_fail_payout BEFORE INSERT ON ledger
    WHEN NEW.action_key='match:a-retry-fixture-final'
    BEGIN SELECT RAISE(ABORT,'fixture_internal_payout_failure'); END;
  `),false);
  assert.equal(accounts.drainMatchOutbox(1),0,'genuine worker transaction fails');
  assert.equal(outbox(matchId).attempts,1);
  assert.equal(outbox(matchId).retry_at,now+1000);
  assert.equal(outbox(freshId).attempts,0);
  const delayed=await read(owner);
  assert.equal(delayed.balance,100);
  assert.deepEqual(delayed.pendingMatches,[safeAborted,{...safeFinal,payoutDelayed:true}]);
  assert.deepEqual(delayed.recentMatches,[]);
  assert.deepEqual(await read(owner,'history'),noHistory);
  const lifecycle=await read(owner,'matches');
  assert.deepEqual(lifecycle.matches.find(row=>row.id===matchId),queued,'public shape of lifecycle REST not altered');
  assert.deepEqual((await read(other)).pendingMatches,[otherFinal],'independent due row stays normal');
  assert.ok(!(await read(other,'matches')).matches.some(row=>row.id===matchId));
  assert.deepEqual(errors,['fixture_internal_payout_failure']);

  sql(db=>db.exec('DROP TRIGGER fixture_fail_payout'),false);
  assert.equal(accounts.drainMatchOutbox(),1,'before backoff ends, only independent fresh match can settle');
  assert.deepEqual((await read(owner)).pendingMatches,delayed.pendingMatches);
  now+=1000;
  assert.equal(accounts.drainMatchOutbox(),1);
  assert.equal(accounts.drainMatchOutbox(),0);
  assert.equal(outbox(matchId),undefined);
  const paid=await read(owner);
  assert.equal(paid.balance,110);
  assert.deepEqual(paid.pendingMatches,[safeAborted]);
  assert.equal(paid.recentMatches.length,1);
  assert.equal(paid.recentMatches[0].coins,10);
  assert.deepEqual(await read(owner,'history'),{matches:paid.recentMatches,nextCursor:null});
  assert.deepEqual((await read(owner,'matches')).matches.find(row=>row.id===matchId),
    {...queued,payout:{state:'applied',coins:10}});
  assert.equal((await read(other)).pendingMatches,undefined);
  assert.deepEqual(await read(owner),paid,'repeated reads are side-effect-free');
});
