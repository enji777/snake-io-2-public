import {createHash,randomUUID} from 'node:crypto';
import {findRankedOpponent,RANKED_RULES,rankedSearchWindow} from './ranked-policy.mjs';

export const RANKED_READY_QUEUE_LIMIT=256;
const accountIdValid=value=>Number.isSafeInteger(value)&&value>0;
const timeValid=value=>Number.isSafeInteger(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER-RANKED_RULES.reconnectMs;
const nonnegativeInteger=value=>Number.isSafeInteger(value)&&value>=0;
const opaque=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const earlier=(a,b)=>a.enqueuedAt-b.enqueuedAt||a.accountId-b.accountId;
const ensure=(condition,error)=>{if(!condition)throw new TypeError(error);};
const idle=Object.freeze({state:'idle'});
const TOO_MANY='ranked_queue_full';

/**
 * Server-only, in-process ranked enrollment; deliberately no HTTP or room
 * integration. Only a trusted, authenticated adapter supplies account ID,
 * policy eligibility, and rating/revision (never request body values).
 *
 * tick() proposes pairs with both existing tickets reserved. accept() emits
 * an internal handoff *only* for the second valid READY. This is not a match
 * start, durable lock, or payout: the caller must reverify account access,
 * current rating/revision and authoritative reservations before starting.
 * finishHandoff() is for the trusted runtime only, after definite terminal
 * release (e.g. confirmed settlement or a provably uncommitted start).
 * Never release on a lost response, disconnect, or elapsed timer alone.
 */
export function createRankedReadyQueue({
  now=()=>Math.floor(performance.now()),makeId=randomUUID,maxEntries=RANKED_READY_QUEUE_LIMIT,
}={}){
  ensure(typeof now==='function'&&typeof makeId==='function'&&Number.isSafeInteger(maxEntries)&&
    maxEntries>0&&maxEntries<=RANKED_READY_QUEUE_LIMIT,'invalid_ranked_queue_options');
  const accounts=new Map(), proposals=new Map();
  let lastAt=-1, idSequence=0n;

  function newId(){
    const seed=makeId();
    ensure(typeof seed==='string'&&seed.length>0&&seed.length<=256,'invalid_ranked_queue_id_seed');
    // Keep ticket and proposal IDs opaque, even with repeated test RNG
    // output. The sequence is not exposed and old IDs do not get recycled.
    idSequence++;
    return createHash('sha256').update(idSequence.toString()).update(':').update(seed).digest('hex');
  }
  function release(proposal,survivingAccount=null){
    proposals.delete(proposal.id);
    for(const entry of proposal.entries){
      const id=entry.ticket.accountId;
      if(id===survivingAccount)entry.proposal=null;
      else accounts.delete(id);
    }
  }
  function at(){
    const current=now();
    ensure(timeValid(current)&&current>=lastAt,'invalid_ranked_queue_time');
    lastAt=current;
    for(const proposal of proposals.values()){
      if(proposal.handoff||current<proposal.deadline)continue;
      // Only a player who actually confirmed wants to keep waiting.
      const survivor=proposal.ready.size===1?proposal.ready.values().next().value:null;
      release(proposal,survivor);
    }
    return current;
  }
  function view(accountId,current){
    const entry=accounts.get(accountId);
    if(!entry)return idle;
    const {ticket,proposal}=entry;
    if(!proposal){
      const waitMs=current-ticket.enqueuedAt;
      return Object.freeze({state:'searching',ticketId:ticket.ticketId,waitMs,
        offerQuickChoice:rankedSearchWindow(waitMs).offerQuickChoice});
    }
    if(proposal.handoff)return Object.freeze({state:'handoff',proposalId:proposal.id});
    return Object.freeze({state:'ready_check',proposalId:proposal.id,deadline:proposal.deadline,
      ready:proposal.ready.has(accountId)});
  }
  const returned=(outcome,accountId,current,handoff)=>Object.freeze({
    outcome,view:view(accountId,current),...(handoff?{handoff}:{}),
  });
  const checkAccount=accountId=>ensure(accountIdValid(accountId),'invalid_ranked_account');

  function enqueue(ticket){
    ensure(ticket!==null&&typeof ticket==='object'&&!Array.isArray(ticket),'invalid_ranked_ticket');
    const {accountId,rating,revision,eligiblePriorMatches,allowed}=ticket;
    checkAccount(accountId);
    ensure(Number.isSafeInteger(rating)&&nonnegativeInteger(revision)&&
      nonnegativeInteger(eligiblePriorMatches)&&typeof allowed==='boolean','invalid_ranked_ticket');
    const current=at();
    if(!allowed||eligiblePriorMatches<RANKED_RULES.eligiblePriorMatches)
      return returned('ineligible',accountId,current);
    if(accounts.has(accountId))return returned('already_enrolled',accountId,current);
    if(accounts.size>=maxEntries)return returned(TOO_MANY,accountId,current);
    accounts.set(accountId,{ticket:Object.freeze({accountId,rating,revision,enqueuedAt:current,ticketId:newId()}),proposal:null});
    return returned('enrolled',accountId,current);
  }

  function tick(){
    const current=at();
    const waiting=[...accounts.values()].filter(entry=>entry.proposal===null)
      .map(({ticket:{accountId,rating,enqueuedAt}})=>({accountId,rating,enqueuedAt})).sort(earlier);
    let made=0;
    for(const candidate of waiting){
      const left=accounts.get(candidate.accountId);
      if(left.proposal)continue;
      const available=waiting.filter(ticket=>accounts.get(ticket.accountId).proposal===null);
      const other=findRankedOpponent(candidate,available,current);
      if(!other)continue;
      const right=accounts.get(other.accountId);
      const proposal={id:newId(),entries:[left,right],deadline:current+RANKED_RULES.readyMs,
        ready:new Set(),handoff:false};
      left.proposal=right.proposal=proposal;
      proposals.set(proposal.id,proposal);
      made++;
    }
    return made;
  }

  function read(accountId){
    checkAccount(accountId);
    return view(accountId,at());
  }

  function accept(accountId,proposalId){
    checkAccount(accountId);
    ensure(opaque(proposalId),'invalid_ranked_proposal_id');
    const current=at(), proposal=accounts.get(accountId)?.proposal;
    if(!proposal||proposal.id!==proposalId)return returned('unavailable',accountId,current);
    if(proposal.handoff||proposal.ready.has(accountId))return returned('already_ready',accountId,current);
    proposal.ready.add(accountId);
    if(proposal.ready.size!==2)return returned('ready',accountId,current);
    proposal.handoff=true;
    const players=proposal.entries.map(({ticket:{accountId,rating,revision}})=>
      Object.freeze({accountId,rating,revision})).sort((a,b)=>a.accountId-b.accountId);
    // Keep reservations and issue the trusted work item synchronously before
    // awaiting durable authority. Duplicate accepts never see this handoff.
    const handoff=Object.freeze({proposalId,version:RANKED_RULES.version,arena:RANKED_RULES.arena,
      readyAt:current,players:Object.freeze(players)});
    return returned('handoff',accountId,current,handoff);
  }

  function cancel(accountId,{ticketId,proposalId}={}){
    checkAccount(accountId);
    ensure((opaque(ticketId)&&proposalId===undefined)||(opaque(proposalId)&&ticketId===undefined),
      'invalid_ranked_cancel_reference');
    const current=at(), entry=accounts.get(accountId), proposal=entry?.proposal;
    if(!entry)return returned('unavailable',accountId,current);
    if(!proposal&&entry.ticket.ticketId===ticketId){
      accounts.delete(accountId);
      return returned('cancelled',accountId,current);
    }
    if(!proposal||proposal.id!==proposalId)return returned('unavailable',accountId,current);
    if(proposal.handoff)return returned('cannot_cancel_handoff',accountId,current);
    const survivor=proposal.entries.find(other=>other!==entry).ticket.accountId;
    release(proposal,survivor);
    return returned('declined',accountId,current);
  }

  function finishHandoff(proposalId){
    ensure(opaque(proposalId),'invalid_ranked_proposal_id');
    at();
    const proposal=proposals.get(proposalId);
    if(!proposal?.handoff)return false;
    release(proposal);
    return true;
  }

  return Object.freeze({enqueue,tick,read,accept,cancel,finishHandoff});
}
