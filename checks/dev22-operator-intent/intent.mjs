import {randomBytes} from 'node:crypto';

const eventPattern=/^fixture-[ab]$/;
const noncePattern=/^[a-f0-9]{64}$/;
export class Denied extends Error {
 constructor(status,reason){super(reason);this.status=status;}
}
const deny=(status,reason)=>{throw new Denied(status,reason);};
const own=(o,names)=>o&&Object.getPrototypeOf(o)===Object.prototype&&
 Reflect.ownKeys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
const tuple=(event,generation)=>typeof event==='string'&&eventPattern.test(event)&&
 Number.isInteger(generation)&&generation>=1&&generation<=9999;
const gate=(session,scope)=>{
 if(!session)deny(401,'operator_login_required');
 if(!session.scopes.has(scope))deny(403,'operator_scope_required');
};

/** In-memory review fixture only. No queue, DB, wallet, callbacks that write,
 * application authorization, HTTP binding or data persistence. */
export function makeIntentModel({epoch,now=Date.now,ttlMs=15000}){
 if(typeof epoch!=='function'||typeof now!=='function'||!Number.isInteger(ttlMs)||ttlMs<100||ttlMs>60000)
  throw new TypeError('fixture_model_configuration');
 const issued=new Map(), accepted=new Map();
 function prune(){
  for(const [key,value] of issued)if(now()>=value.expiresAt+60000)issued.delete(key);
 }
 function prepare(session,body){
  gate(session,'retry:prepare');
  if(!own(body,['event','generation'])||!tuple(body.event,body.generation))deny(400,'unknown_fixture_tuple');
  if(epoch(body.event)!==body.generation)deny(409,'stale_fixture_generation');
  prune();
  if(issued.size>=160||[...issued.values()].filter(row=>row.session===session.id&&!row.used&&row.expiresAt>now()).length>=8)
   deny(429,'fixture_intent_limit');
  const nonce=randomBytes(32).toString('hex'),expiresAt=now()+ttlMs;
  issued.set(nonce,{session:session.id,event:body.event,generation:body.generation,expiresAt,used:false});
  return {event:body.event,generation:body.generation,nonce,expiresAt};
 }
 function confirm(session,body){
  gate(session,'retry:confirm');
  if(!own(body,['event','generation','nonce'])||!tuple(body.event,body.generation)||
    typeof body.nonce!=='string'||!noncePattern.test(body.nonce))deny(400,'invalid_fixture_confirmation');
  const intent=issued.get(body.nonce);
  if(!intent||intent.session!==session.id||intent.event!==body.event||intent.generation!==body.generation)
   deny(409,'fixture_intent_mismatch');
  if(intent.used)deny(409,'fixture_intent_consumed');
  if(now()>=intent.expiresAt)deny(409,'fixture_intent_expired');
  if(epoch(intent.event)!==intent.generation)deny(409,'stale_fixture_generation');
  const key=intent.event+':'+intent.generation;
  if(accepted.has(key))deny(409,'fixture_confirmation_exists');
  if(accepted.size>=64)deny(429,'fixture_acceptance_limit');
  // No await or caller callback between the state changes. This only records
  // a synthetic acknowledgement; a real durable/authorized transaction is separate.
  const decision=Object.freeze({event:intent.event,generation:intent.generation,state:'accepted'});
  intent.used=true;accepted.set(key,decision);
  return decision;
 }
 function lookup(session,body){
  gate(session,'retry:read');
  if(!own(body,['event','generation'])||!tuple(body.event,body.generation))deny(400,'unknown_fixture_tuple');
  return accepted.get(body.event+':'+body.generation)??{event:body.event,generation:body.generation,state:'unknown'};
 }
 return Object.freeze({prepare,confirm,lookup});
}
