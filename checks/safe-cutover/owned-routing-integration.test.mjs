import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {makeUnifiedServer} from '../../server.mjs';
import {client,bounded} from '../launcher-graceful/fixture.mjs';
import {createOwnedRouteSequencer} from './owned-route-gate.mjs';
import {launchOwned,makeFixtureIngress} from './owned-integration-fixture.mjs';

const origin=port=>'http://127.0.0.1:'+port;

test('guarded ingress keeps active signed play on A, parks, and routes only to ready same-DB owner B',
  {timeout:20000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-owned-guarded-switch-'));
  const cancelling=new AbortController();
  const signal=AbortSignal.any([cancelling.signal,AbortSignal.timeout(16000)]);
  const dbPath=join(dir,'accounts.sqlite');
  let a,b,aId,bId,bOrigin,ingress;
  const sourceFenced=Promise.withResolvers(),allowTargetStart=Promise.withResolvers();
  const parked=Promise.withResolvers(),targetVerified=Promise.withResolvers(),allowTargetReady=Promise.withResolvers();
  t.after(async()=>{
    cancelling.abort();
    allowTargetStart.resolve();allowTargetReady.resolve();
    await ingress?.close();
    await Promise.all([a?.cleanup(),b?.cleanup()]);
    await rm(dir,{recursive:true,force:true});
  });
  const sql=(read,readOnly=true)=>{
    const db=new DatabaseSync(dbPath,{readOnly});
    try{return read(db);}finally{db.close();}
  };
  const lookup=(where='')=>sql(db=>db.prepare(
    'SELECT match_id AS id,state,finish_payload AS payload FROM match_lifecycle_v1 '+where
  ).all());
  const payoutCount=id=>sql(db=>db.prepare('SELECT count(*) AS n FROM ledger WHERE action_key=?').get('match:'+id).n);
  const queued=id=>sql(db=>db.prepare('SELECT payload FROM match_outbox WHERE id=?').get(id)?.payload);
  // Initialize schema through the normal app, then install synthetic delay
  // while no app owner is open. It blocks payout, not the durable receipt.
  const initializer=makeUnifiedServer({dbPath});await initializer.stop();
  sql(db=>db.exec("CREATE TRIGGER fixture_delay_reward BEFORE INSERT ON ledger WHEN NEW.action_key LIKE 'match:%' BEGIN SELECT RAISE(ABORT,'fixture_delayed_payout'); END;"),false);
  a=launchOwned(dbPath,signal);aId=String(a.pid);
  const aOrigin=origin(await a.startup);
  const originalInode=(await stat(dbPath)).ino;
  const gate=createOwnedRouteSequencer({
    source:{
      instance:aId,origin:aOrigin,
      async beginDrain(){
        const {fenced,completion}=a.beginDrain();
        await fenced;
        sourceFenced.resolve();
        return completion;
      },
      async close(){
        const [code,exitSignal]=await a.stop();
        assert.equal(exitSignal,null);
        assert.equal(code,0);
        return true;
      }
    },
    async startTarget(){
      // These assertions also independently check the adapter is invoked
      // only after the actual source process exits and its DB lock releases.
      assert.deepEqual(await a.exit,[0,null]);
      parked.resolve();
      await allowTargetStart.promise;
      signal.throwIfAborted();
      b=launchOwned(dbPath,signal);bId=String(b.pid);
      assert.notEqual(bId,aId);
      bOrigin=origin(await b.startup);
      assert.notEqual(bOrigin,aOrigin);
      assert.equal((await stat(dbPath)).ino,originalInode);
      return {
        instance:bId,origin:bOrigin,
        async ready({signal:gateSignal}){
          const response=await fetch(bOrigin+'/health',{signal:AbortSignal.any([signal,gateSignal])});
          assert.equal(response.status,200);
          assert.deepEqual(await response.json(),{ok:true});
          targetVerified.resolve();
          await allowTargetReady.promise;
          return true;
        }
      };
    },
    timeoutMs:12000
  });
  ingress=await makeFixtureIngress(gate.route);
  const api=client(ingress.base);
  const account=await api.register('Owned_Routing_Synthetic');
  assert.equal(await api.balance(account.cookie),100);
  const seat=await api.enter(account.cookie),stream=await api.watch(seat);
  await stream.phase('waiting');
  await api.start(seat);
  const active=await stream.phase('active');
  assert.equal(active.players.find(p=>p.id===seat.id)?.alive,true);
  const activeReceipt=lookup();
  assert.equal(activeReceipt.length,1);assert.equal(activeReceipt[0].state,'started');
  assert.equal(payoutCount(activeReceipt[0].id),0);

  const switching=gate.switch();
  void switching.catch(()=>{});
  await bounded(sourceFenced.promise,3500,'source did not fence');
  assert.equal(gate.route().origin,aOrigin);
  const fenced=await api.call('room',{data:{mode:'timed'}});
  assert.equal(fenced.headers.get('x-fixture-upstream'),aId);
  assert.equal(fenced.status,503);assert.deepEqual(await fenced.json(),{error:'server_draining'});
  assert.equal(b,undefined,'must not launch replacement during active source match');
  const own=active.players.find(p=>p.id===seat.id);
  const angle=Math.atan2(active.world.height/2-own.y,active.world.width/2-own.x);
  const input=await api.op(seat,'input',{data:{seq:1,angle,boost:false}});
  assert.equal(input.status,200);assert.equal(input.headers.get('x-fixture-upstream'),aId);
  assert.deepEqual(await input.json(),{ok:true,seq:1});

  const finalFrame=await stream.phase('finished');
  assert.equal(finalFrame.round.cause,'time');
  assert.equal(finalFrame.players.find(p=>p.id===seat.id)?.ack,1);
  await bounded(parked.promise,4500,'verified source exit did not park ingress');
  assert.equal(gate.route().origin,null);
  assert.equal(b,undefined);
  const paused=await api.call('room',{data:{mode:'timed'}});
  assert.equal(paused.status,503);assert.equal(paused.headers.get('x-fixture-upstream'),'parked');
  assert.deepEqual(await paused.json(),{error:'cutover_parked'});
  const [closedReceipt]=lookup();
  assert.equal(closedReceipt.id,activeReceipt[0].id);assert.equal(closedReceipt.state,'final');
  assert.deepEqual(JSON.parse(closedReceipt.payload).ranking,finalFrame.round.ranking);
  assert.equal(queued(closedReceipt.id),closedReceipt.payload);
  assert.equal(payoutCount(closedReceipt.id),0);
  // A is exited and B not started: no app writer overlaps this disposable
  // trigger removal. B's real startup worker applies the existing outbox.
  sql(db=>db.exec('DROP TRIGGER fixture_delay_reward'),false);

  allowTargetStart.resolve();
  await bounded(targetVerified.promise,4500,'replacement never verified');
  assert.equal(gate.route().origin,null,'target health alone is not a switch');
  const retryDeadline=performance.now()+4000;
  while(payoutCount(closedReceipt.id)===0&&performance.now()<retryDeadline)
    await delay(50,null,{signal});
  assert.equal(gate.route().origin,null,'target playback must finish behind the ready barrier');
  assert.equal(payoutCount(closedReceipt.id),1);
  assert.equal(queued(closedReceipt.id),undefined);
  const backgroundHistory=await client(bOrigin+'/').history(account.cookie);
  assert.equal(backgroundHistory.length,1);
  assert.equal(backgroundHistory[0].id,closedReceipt.id);
  assert.deepEqual(backgroundHistory[0].payout,{state:'applied',coins:10});
  const stillPaused=await api.call('room',{data:{mode:'timed'}});
  assert.equal(stillPaused.status,503);assert.equal(stillPaused.headers.get('x-fixture-upstream'),'parked');
  await stillPaused.arrayBuffer();
  allowTargetReady.resolve();
  const completed=await switching;
  assert.deepEqual(completed,{status:'switched',from:aId,to:bId});
  assert.equal(gate.route().instance,bId);
  assert.equal(b.pid!==a.pid,true);
  assert.deepEqual(lookup(),[closedReceipt]);
  const positive=await api.call('room',{cookie:account.cookie,data:{mode:'timed'}});
  assert.equal(positive.status,201);assert.equal(positive.headers.get('x-fixture-upstream'),bId);
  assert.ok((await positive.json()).room);
  const history=await api.history(account.cookie);
  assert.equal(history.length,1);
  assert.equal(history[0].id,closedReceipt.id);
  assert.equal(history[0].state,'final');
  assert.equal(history[0].score,finalFrame.round.ranking[0].score);
  assert.deepEqual(history[0].payout,{state:'applied',coins:10});
  assert.equal(await api.balance(account.cookie),110);
  assert.equal(payoutCount(closedReceipt.id),1);
  console.log('real A paid match: fence rejects admission, A input/final ACK=1; A exited 0; '+
    'ingress parks; B opens same DB and verifies health; fresh B admission 201; exact receipt and one +10');
});
