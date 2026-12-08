import {types} from 'node:util';

const MAX_SAMPLE_ROWS = 64;
const SCHEMA = 'own-reward-queue-disposition-v1';
const COVERAGE = new Set(['complete', 'bounded_prefix']);
const AGE_BUCKETS = new Set(['lt_60s', '60s_to_lt_5m', 'gte_5m']);
const BLOCKED_REASONS = Object.freeze([
  'final_integrity_conflict',
  'unsupported_reward_policy',
  'invalid_award_contract',
]);
const unavailable = () => { throw new Error('queue_disposition_unavailable'); };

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

function entries(rows){
  if (types.isProxy(rows) || !Array.isArray(rows) || rows.length > MAX_SAMPLE_ROWS)
    unavailable();
  const own = Object.getOwnPropertyDescriptors(rows);
  if (Reflect.ownKeys(own).length !== rows.length+1) unavailable();
  return Array.from({length:rows.length}, (_,i) => {
    const item = own[i];
    if (!item || !item.enumerable || !Object.hasOwn(item,'value')) unavailable();
    return item.value;
  });
}

/**
 * Pure future adapter contract, not the current read-only queue probe.
 * Caller must provide one consistent, own authorized queue selection and
 * authoritative persisted disposition. Rows must be unique before redaction:
 * this function deliberately receives no identifier. 'bounded_prefix' means
 * caller observed a separate overflow row beyond the included 64.
 */
export function summarizeQueueDisposition(input){
  const {coverage,rows} = fields(input,['coverage','rows']);
  if (!COVERAGE.has(coverage)) unavailable();
  const sampled = entries(rows);
  if (coverage === 'bounded_prefix' && sampled.length !== MAX_SAMPLE_ROWS) unavailable();

  let pending = 0, due = 0, blocked = 0;
  const reasons = Object.fromEntries(BLOCKED_REASONS.map(reason => [reason,0]));
  for (const raw of sampled){
    // No status getters, prototype lookups, field coercion or heuristic pairing.
    if (!raw || typeof raw !== 'object' || types.isProxy(raw)) unavailable();
    const status = Object.getOwnPropertyDescriptor(raw,'state')?.value;
    if (status === 'pending'){
      const row = fields(raw,['state','retryDue','ageBucket','attempts','attemptsClipped']);
      if (typeof row.retryDue !== 'boolean' || !AGE_BUCKETS.has(row.ageBucket) ||
          !Number.isInteger(row.attempts) || row.attempts < 0 || row.attempts > 255 ||
          typeof row.attemptsClipped !== 'boolean' || (row.attemptsClipped && row.attempts !== 255))
        unavailable();
      pending++;
      if (row.retryDue) due++;
    } else if (status === 'blocked'){
      const row = fields(raw,['state','reason']);
      if (!BLOCKED_REASONS.includes(row.reason)) unavailable();
      blocked++;
      reasons[row.reason]++;
    } else unavailable();
  }
  return Object.freeze({
    schema:SCHEMA,coverage,sampledRows:sampled.length,
    pending:Object.freeze({sampledTotal:pending,sampledDue:due,sampledWaiting:pending-due}),
    blocked:Object.freeze({sampledTotal:blocked,sampledByReason:Object.freeze(reasons)}),
  });
}
