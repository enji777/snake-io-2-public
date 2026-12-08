import test from 'node:test';
import assert from 'node:assert/strict';
import {createRankedReadyQueue} from '../ranked-ready-queue.mjs';
import {makeRankedLocalCoordinator} from '../ranked-local-coordinator.mjs';
const seed=81;

function paired(){
 let now=100;
 const queue=createRankedReadyQueue({now:()=>now,makeId:()=> 'coordinator-test'});
 const players=[1,2].map(accountId=>({accountId,rating:1000,revision:0,eligiblePriorMatches:10,allowed:true}));
 for(const p of players)queue.enqueue(p);
 queue.tick();
 const proposalId=queue.read(1).proposalId;
 queue.accept(1,proposalId);
 const {handoff}=queue.accept(2,proposalId);
 const row={matchId:'rank_'+proposalId,seasonId:'test',state:'started',players:handoff.players};
 return {queue,handoff,row,proposalId,now:()=>now,tick:()=>now+=40};
}
function game(paired,ledger){
 return makeRankedLocalCoordinator({queue:paired.queue,ledger,seasonId:'test',now:paired.now,makeSeed:()=>seed});
}

test('ambiguous start never opens physics until the exact durable start is read',async()=>{
 const p=paired();let read=null,starts=0;
 const coordinator=game(p,{
  async start(){starts++;throw Error('missing response');},async read(){return read;},async settle(){assert.fail('no final');}
 });
 assert.equal((await coordinator.start(p.handoff,['One','Two'])).state,'start_unconfirmed');
 assert.equal(coordinator.tick(p.proposalId,p.tick()).state,'start_unconfirmed');
 assert.equal(coordinator.input(p.proposalId,{},p.now()),'disabled');
 assert.equal((await coordinator.reconcile(p.proposalId)).state,'start_unconfirmed');
 read={...p.row,seasonId:'elsewhere'};
 assert.equal((await coordinator.reconcile(p.proposalId)).state,'start_unconfirmed');
 read=p.row;
 assert.equal((await coordinator.reconcile(p.proposalId)).state,'running');
 assert.equal(coordinator.view(p.proposalId).snapshot.phase,'countdown');
 assert.equal(starts,1);
});

test('stale matched revisions stop before play and release only after a technical abort',async()=>{
 const p=paired();const changed={...p.row,players:[{...p.row.players[0],revision:1},p.row.players[1]]};
 let settleCalls=0,receipt;
 const coordinator=game(p,{
  async start(){return changed;},async read(){return receipt;},
  async settle(matchId,result,digest){
   settleCalls++;
   assert.equal(matchId,p.row.matchId);
   assert.deepEqual(result,{kind:'aborted',cause:'technical_abort',winnerAccountId:null});
   receipt={...changed,state:result.kind,cause:result.cause,winnerAccountId:null,
    receiptDigest:digest,players:changed.players.map(player=>({...player,delta:null}))};
   return {...receipt,receiptDigest:'x'};
  }
 });
 assert.equal((await coordinator.start(p.handoff,['One','Two'])).state,'needs_settlement');
 assert.equal(coordinator.tick(p.proposalId,p.tick()).state,'needs_settlement');
 assert.equal(p.queue.read(1).state,'handoff');
 assert.equal((await coordinator.settle(p.proposalId)).state,'settlement_unconfirmed');
 assert.equal(p.queue.read(2).state,'handoff');
 assert.equal((await coordinator.reconcile(p.proposalId)).state,'confirmed');
 assert.equal(p.queue.read(2).state,'idle');
 assert.equal(settleCalls,1);
});
