import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOwnedRetryIntent,retryScopes} from './owned-retry-intent.mjs';

const origin='https://127.0.0.1:32017',matchId='fixture-match-123', generation=2;
function kit({retry=async()=>new Date(0),readback=async()=>null}={}){
 let tick=100;
 const sessionA='synthetic_session_one_eligible';
 const sessionB='synthetic_session_two_eligible';
 const auth={
  operator:[sessionA,'ops_qa',Object.values(retryScopes)],
  other:[sessionB,'ops_qa',Object.values(retryScopes)],
  viewer:[sessionA,'ops_qa',['reward.view']],
  preparer:[sessionA,'ops_qa',[retryScopes.prepare]],
  torn:[sessionA,'ops_qa',Object.values(retryScopes)]
 };
 const api=makeOwnedRetryIntent({publicOrigin:origin,now:()=>tick,authorize:async(key,scope,details)=>{
  const found=auth[key];
  if(!found||!found[2].includes(scope)||(details.matchId!==matchId&&details.matchId!=='fixture-another-123'))return null;
  return {actor:found[1],session:found[0],scope};
 },repository:{retry,readback}});
 const req=(more={})=>({origin,authority:'operator',matchId,generation,confirmed:true,...more});
 return {api,req,advance:n=>{tick+=n;},auth};
}

test('operator retry requires distinct scope, correct origin, same event, generation and browser session',async()=>{
 let calls=0;
 const {api,req}=kit({retry:async()=>{calls++;return new Date(0);}});
 assert.throws(()=>makeOwnedRetryIntent({publicOrigin:'https://example.test:8090'}),/owned_retry_intent_config/);
 for(const more of [{authority:'viewer'},{origin:'https://127.0.0.1:32018'},{matchId:'not-reviewed'},{generation:'2'}])
  assert.equal((await api.prepare(req(more))).state,'refused');
 const {intent,expiresInMs}=await api.prepare(req());
 assert.equal(expiresInMs,30000);
 assert.equal((await api.prepare(req())).state,'already_pending');
 assert.equal((await api.readback(req({intent}))).state,'not_submitted');
 for(const more of [{authority:'other'},{authority:'preparer'},{matchId:'fixture-another-123'},{generation:3},{confirmed:false},{origin:'null'}])
  assert.equal((await api.confirm(req({intent,...more}))).state,'refused');
 assert.equal(calls,0);
 assert.deepEqual(await api.confirm(req({intent})),{state:'queued',acceptedAt:'1970-01-01T00:00:00.000Z'});
 assert.equal((await api.confirm(req({intent}))).state,'queued');
 assert.equal(calls,1);
 assert.equal((await api.prepare(req())).state,'already_submitted');
});

test('one confirmation in flight, unknown read does not resend, exact durable readback reconciles',async()=>{
 let finish,commands=0,reads=0,shape=null,known=false;
 const {api,req}=kit({retry:async(actor,job)=>{
  assert.equal(actor,'ops_qa');shape=job;commands++;
  await new Promise(resolve=>{finish=resolve;});throw Error('fixture lost acknowledgement');
 },readback:async(actor,job)=>{assert.equal(actor,'ops_qa');assert.deepEqual(job,shape);reads++;return known?new Date(9876):null;}});
 const {intent}=await api.prepare(req());
 const command=api.confirm(req({intent}));
 while(!finish)await Promise.resolve();
 assert.equal((await api.confirm(req({intent}))).state,'processing');
 assert.equal((await api.readback(req({intent}))).state,'processing');
 finish(); assert.equal((await command).state,'unknown');
 assert.equal((await api.confirm(req({intent}))).state,'unknown');
 assert.equal((await api.prepare(req())).state,'already_pending');
 assert.equal((await api.readback(req({intent,authority:'preparer'}))).state,'refused');
 assert.equal((await api.readback(req({intent}))).state,'unknown');
 known=true;
 assert.equal((await api.readback(req({intent}))).state,'queued');
 assert.equal((await api.confirm(req({intent}))).state,'queued');
 assert.equal(commands,1);assert.equal(reads,2);
 assert.match(shape.operationId,/^[0-9a-f-]{36}$/);
});

test('expiry and live authorization changes refuse a prepared operation without queue access',async()=>{
 let submissions=0;
 const {api,req,advance,auth}=kit({retry:async()=>{submissions++;return null;}});
 const {intent}=await api.prepare(req());
 advance(30000);
 assert.equal((await api.confirm(req({intent}))).state,'expired');
 const granted=await api.prepare(req({matchId:'fixture-another-123'}));
 auth.operator[2]=[retryScopes.prepare];
 assert.equal((await api.confirm(req({intent:granted.intent,matchId:'fixture-another-123'}))).state,'refused');
 advance(300000);
 assert.equal((await api.readback(req({intent}))).state,'refused');
 assert.equal(submissions,0);
});

test('cancel is scoped and only removes an unused intent',async()=>{
 let commands=0;
 const {api,req}=kit({retry:async()=>{commands++;return new Date(5000);}});
 let {intent}=await api.prepare(req());
 assert.equal((await api.cancel(req({intent,authority:'viewer'}))).state,'refused');
 assert.equal((await api.cancel(req({intent,authority:'other'}))).state,'refused');
 assert.equal((await api.cancel(req({intent}))).state,'cancelled');
 assert.equal((await api.confirm(req({intent}))).state,'refused');
 assert.equal(commands,0);
 ({intent}=await api.prepare(req()));
 assert.equal((await api.confirm(req({intent}))).state,'queued');
 assert.equal((await api.cancel(req({intent}))).state,'refused');
 assert.equal((await api.readback(req({intent}))).state,'queued');
 assert.equal(commands,1);
});
