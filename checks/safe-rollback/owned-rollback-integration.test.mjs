import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {makeUnifiedServer} from '../../server.mjs';
import {client,bounded} from '../launcher-graceful/fixture.mjs';
import {launchOwned,makeFixtureIngress} from '../safe-cutover/owned-integration-fixture.mjs';
import {createOwnedRouteSequencer} from '../safe-cutover/owned-route-gate.mjs';
import {createOwnedRollbackSequencer} from './owned-rollback-gate.mjs';
import {runtimeDigest,startRollbackChild} from './rollback-integration-fixture.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const expectedDigest='6656931fd487044470b5a601a07976ef06d03be6795a17be27ae633c30fafeb8';
const endpoint=(child,port)=>({instance:String(child.pid),origin:'http://127.0.0.1:'+port});
const cleanExit=async child=>{assert.deepEqual(await child.stop(),[0,null]);return true;};

test('a live but not-ready B leaves ingress parked until explicit proven restore to archived A2',
 {timeout:20000},async t=>{
  assert.ok(process.env.SNAKE_QA_PRIOR_ROOT,'set exact archived prior source root explicitly');
  const prior=await realpath(process.env.SNAKE_QA_PRIOR_ROOT);
  assert.notEqual(prior,await realpath(root));
  assert.equal(await runtimeDigest(root),expectedDigest,'same runtime revision required for this rehearsal');
  const dir=await mkdtemp(join(tmpdir(),'snake-owned-rollback-')),dbPath=join(dir,'accounts.sqlite');
  const cancel=new AbortController(),signal=AbortSignal.any([cancel.signal,AbortSignal.timeout(16000)]);
  const readyProof=Promise.withResolvers(),confirmRoute=Promise.withResolvers();
  let a,b,a2,ingress,rollback;
  t.after(async()=>{
    cancel.abort();confirmRoute.resolve();
    await ingress?.close();
    await Promise.all([a?.cleanup(),b?.cleanup(),a2?.cleanup()]);
    await rm(dir,{recursive:true,force:true});
  });
  const sql=(work,readOnly=true)=>{
    const db=new DatabaseSync(dbPath,{readOnly});try{return work(db);}finally{db.close();}
  };
  const burden=()=>sql(db=>({
    receipt:db.prepare('SELECT match_id AS id,state,finish_payload AS payload FROM match_lifecycle_v1').all().map(row=>({...row})),
    pending:db.prepare('SELECT id,payload FROM match_outbox').all().map(row=>({...row})),
    rewards:db.prepare("SELECT account_id AS account,action_key AS action,delta FROM ledger WHERE action_key LIKE 'match:%'").all().map(row=>({...row})),
    schema:db.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>({...row})),
    check:db.prepare('PRAGMA quick_check').get().quick_check
  }));
  const dbIdentity=async()=>{
    const {dev,ino}=await stat(dbPath);return {dev,ino,canonical:await realpath(dbPath)};
  };
  const initializer=makeUnifiedServer({dbPath});await initializer.stop();
  const identity=await dbIdentity(),{schema:originalSchema}=burden();
  sql(db=>db.exec("CREATE TRIGGER fixture_delayed_rollback_payout BEFORE INSERT ON ledger WHEN NEW.action_key LIKE 'match:%' BEGIN SELECT RAISE(ABORT,'fixture_delayed_rollback_payout'); END;"),false);
  a=launchOwned(dbPath,signal);
  const old=endpoint(a,await a.startup);
  let replacement,terminal,bStarts=0,baselineStarts=0;
  let account,finalFrame;
  const gate=createOwnedRouteSequencer({
    source:{...old,beginDrain:()=>a.beginDrain().completion,close:()=>cleanExit(a)},
    async startTarget(){
      assert.deepEqual(await a.exit,[0,null]);
      assert.deepEqual(await dbIdentity(),identity);
      terminal=burden();
      assert.equal(terminal.check,'ok');assert.equal(terminal.receipt.length,1);
      const [receipt]=terminal.receipt;
      assert.equal(receipt.state,'final');
      assert.deepEqual(terminal.pending,[{id:receipt.id,payload:receipt.payload}]);
      assert.deepEqual(terminal.rewards,[]);
      // The fixture delay is removed only after actual A exit and before B
      // starts. No product records, receipt, worker timing or queue edits.
      sql(db=>db.exec('DROP TRIGGER fixture_delayed_rollback_payout'),false);
      bStarts++;
      b=startRollbackChild({role:'rejected',dbPath,root,signal});
      const {port,digest}=await b.ready;
      assert.equal(digest,expectedDigest);
      replacement=endpoint(b,port);
      return {...replacement,async ready({signal:gateSignal}){
        const probeSignal=AbortSignal.any([signal,gateSignal]);
        const timeout=performance.now()+4200;
        while(!burden().rewards.length&&performance.now()<timeout)await delay(60,null,{signal:probeSignal});
        const target=client(replacement.origin+'/');
        assert.equal(await target.balance(account.cookie),110,'B real worker applied the original reward before refusal');
        const live=await fetch(replacement.origin+'/health',{signal:probeSignal});
        assert.equal(live.status,200);assert.deepEqual(await live.json(),{ok:true});
        const ready=await fetch(replacement.origin+'/ready',{signal:probeSignal});
        assert.equal(ready.status,503);assert.deepEqual(await ready.json(),{ready:false});
        return false;
      }};
    }
  });
  ingress=await makeFixtureIngress(()=>rollback?.route()??gate.route());
  const api=client(ingress.base);
  const parked=async()=>{
    const response=await api.call('room',{cookie:account.cookie,data:{mode:'timed'}});
    assert.equal(response.status,503);assert.equal(response.headers.get('x-fixture-upstream'),'parked');
    assert.deepEqual(await response.json(),{error:'cutover_parked'});
  };
  account=await api.register('Owned_Rollback_Fixture');
  const seat=await api.enter(account.cookie),stream=await api.watch(seat);
  await stream.phase('waiting');await api.start(seat);
  const active=await stream.phase('active');
  assert.equal(active.players.find(p=>p.id===seat.id)?.alive,true);
  assert.equal(burden().receipt[0].state,'started');
  const switching=gate.switch();void switching.catch(()=>{});
  finalFrame=await stream.phase('finished');
  const failedAttempt=await switching;
  assert.deepEqual(failedAttempt,{status:'blocked',reason:'target_not_ready'});
  assert.equal(finalFrame.round.cause,'time');
  assert.deepEqual(JSON.parse(terminal.receipt[0].payload).ranking,finalFrame.round.ranking);
  const [receipt]=terminal.receipt;
  const settled=burden();
  assert.deepEqual(settled.receipt,[receipt]);assert.deepEqual(settled.pending,[]);
  assert.deepEqual(settled.rewards,[{account:account.id,action:'match:'+receipt.id,delta:10}]);
  assert.equal(settled.check,'ok');assert.deepEqual(settled.schema,originalSchema);
  assert.deepEqual(gate.route(),{phase:'blocked',origin:null,instance:null});await parked();
  assert.equal(gate.switch(),switching);
  assert.equal(bStarts,1);assert.equal(baselineStarts,0);

  rollback=createOwnedRollbackSequencer({
    failedRoute:gate.route,failedAttempt,retired:old,rejected:{...replacement,close:()=>cleanExit(b)},
    baselineDigest:expectedDigest,verifyBaseline:()=>runtimeDigest(prior),
    async startBaseline(){
      assert.deepEqual(await b.exit,[0,null],'rejected worker must be actually closed before A2 opens');
      assert.deepEqual(await dbIdentity(),identity);
      baselineStarts++;
      a2=startRollbackChild({role:'baseline',dbPath,root:prior,signal});
      const {port,digest}=await a2.ready;
      const back=endpoint(a2,port);
      return {...back,runtimeDigest:digest,async ready({signal:gateSignal}){
        const live=await fetch(back.origin+'/health',{signal:AbortSignal.any([signal,gateSignal])});
        assert.equal(live.status,200);assert.deepEqual(await live.json(),{ok:true});
        const restored=client(back.origin+'/'),history=await restored.history(account.cookie);
        assert.equal(history.length,1);assert.equal(history[0].id,receipt.id);
        assert.deepEqual(history[0].payout,{state:'applied',coins:10});
        assert.equal(await restored.balance(account.cookie),110);
        assert.deepEqual(await dbIdentity(),identity);assert.deepEqual(burden(),settled);
        readyProof.resolve();
        await confirmRoute.promise;
        return true;
      }};
    }
  });
  await parked();assert.equal(baselineStarts,0,'creating a recovery guard cannot restart anything');
  const restoring=rollback.restore();void restoring.catch(()=>{});
  await bounded(readyProof.promise,5000,'baseline did not prove real ready');
  await parked();
  confirmRoute.resolve();
  assert.deepEqual(await restoring,{status:'restored',to:String(a2.pid)});
  assert.equal(baselineStarts,1);assert.equal(gate.route().origin,null,'old decision stays terminal');
  const accepted=await api.call('room',{cookie:account.cookie,data:{mode:'timed'}});
  assert.equal(accepted.status,201);assert.equal(accepted.headers.get('x-fixture-upstream'),String(a2.pid));
  assert.ok((await accepted.json()).room);assert.deepEqual(burden(),settled);
  console.log('A final queued -> B actual /health 200 and /ready 503, one +10, ingress parked -> '+
    'explicit B stop 0 -> A2 exact archived runtime and same SQLite -> A2 ready -> fresh signed admission 201');
});
