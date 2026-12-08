import {types} from 'node:util';
import {summarizeQueueDisposition} from './queue-disposition.mjs';

const SCHEMA = 'own-reward-retry-readback-v1';
const unavailable = () => { throw new Error('queue_retry_readback_unavailable'); };

function fields(input, expected){
  if (!input || typeof input !== 'object' || types.isProxy(input) || Array.isArray(input))
    unavailable();
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) unavailable();
  const own = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(own).length !== expected.length ||
      expected.some(key => !Object.hasOwn(own,key) || !own[key].enumerable ||
        !Object.hasOwn(own[key],'value'))) unavailable();
  return Object.fromEntries(expected.map(key => [key,own[key].value]));
}

function tag(input, key){
  if (!input || typeof input !== 'object' || types.isProxy(input)) unavailable();
  return Object.getOwnPropertyDescriptor(input,key)?.value;
}

function readCommand(source){
  switch(tag(source,'result')){
    case 'accepted': {
      const row=fields(source,['result','readback']);
      if (row.readback==='committed_now')
        return Object.freeze({messageKey:'queue_retry_accepted_now',outcome:'accepted'});
      if (row.readback==='existing_receipt')
        return Object.freeze({messageKey:'queue_retry_previously_accepted',outcome:'accepted'});
      return unavailable();
    }
    case 'rejected': {
      const row=fields(source,['result','reason']);
      if (row.reason==='already_settled')
        return Object.freeze({messageKey:'queue_retry_rejected_settled',outcome:'rejected'});
      if (row.reason==='not_blocked')
        return Object.freeze({messageKey:'queue_retry_rejected_not_blocked',outcome:'rejected'});
      return unavailable();
    }
    case 'unknown':
      fields(source,['result']);
      return Object.freeze({messageKey:'queue_retry_outcome_unknown',outcome:'unknown'});
    default:
      return unavailable();
  }
}

function readEvent(source){
  switch(tag(source,'state')){
    case 'pending': {
      const row=fields(source,['state','retryDue']);
      if (typeof row.retryDue!=='boolean') return unavailable();
      return Object.freeze({
        messageKey:row.retryDue?'queue_event_pending_due':'queue_event_pending_waiting',
        state:'pending',
      });
    }
    case 'blocked': {
      const row=fields(source,['state','reason']);
      if (typeof row.reason!=='string') return unavailable();
      // Keep exactly the current future-adapter allowlist without silently
      // importing any database values or repeating it in a second module.
      summarizeQueueDisposition({coverage:'complete',rows:[{state:'blocked',reason:row.reason}]});
      return Object.freeze({messageKey:'queue_event_currently_blocked',state:'blocked',reason:row.reason});
    }
    case 'settled':
      fields(source,['state']);
      return Object.freeze({messageKey:'queue_event_currently_settled',state:'settled'});
    case 'unknown':
      fields(source,['state']);
      return Object.freeze({messageKey:'queue_event_current_state_unknown',state:'unknown'});
    default:
      return unavailable();
  }
}

/**
 * Pure shape/meaning check for a possible future verified operations reader.
 * Caller must already authorize, correlate to the same event, redact and
 * check the two sources. No database/API/permissions/identities/side effects.
 * Command history and current state are intentionally independent: accepting a
 * retry is not payout, and a replay does not guarantee current pending status.
 */
export function projectQueueRetryReadback(input){
  try{
    const {command,currentEvent}=fields(input,['command','currentEvent']);
    return Object.freeze({schema:SCHEMA,command:readCommand(command),currentEvent:readEvent(currentEvent)});
  }catch{
    return unavailable();
  }
}
