import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {makeUnifiedServer} from '../../server.mjs';
import {makeRankedPlayRuntime} from '../../online/ranked-play-runtime.mjs';
import {makeRankedDuel,rankedMmrSettlement} from '../../online/ranked-policy.mjs';

// Browser fixture only: separate exact tests exercise the real native ledger.
// The stock account adapter and both real queued browser clients are used.
const dbPath=process.argv[2];if(!dbPath)throw Error('Missing isolated test database');
const print=value=>console.log(JSON.stringify(value));
const users=new Set(['RankEligibleMobile','RankEligibleDesktop','RankNinePrior']);
const ratings=new Map(),rows=new Map();
let settled=0;
const ledger={
 async start({matchId,seasonId,accountIds}){
  if(rows.has(matchId))return rows.get(matchId);
  const players=accountIds.slice().sort((a,b)=>a-b)
   .map(accountId=>({accountId,...(ratings.get(accountId)??{rating:1000,revision:0}),delta:null}));
  const row={matchId,seasonId,state:'started',players};
  rows.set(matchId,row);return row;
 },
 async settle(matchId,result,digest){
  const row=rows.get(matchId);
  if(!row)throw Error('Fixture match not started');
  if(row.state!=='started'){
   if(row.receiptDigest===digest)return row;
   throw Error('Fixture receipt conflict');
  }
  let players=row.players;
  if(result.kind==='rated'){
   const policy=makeRankedDuel({now:0,players:players.map(({delta,...player})=>player)});
   // Apply the paired rating policy to the actual fixture's server outcome;
   // simulation and transport use the same path as the native witness.
   const delta=rankedMmrSettlement({...policy,result});
   players=players.map((p,i)=>{
    const m=delta[i];ratings.set(p.accountId,{rating:m.ratingAfter,revision:m.revisionAfter});
    return {...p,delta:m.delta};
   });
  }
  const done={...row,state:result.kind,cause:result.cause,winnerAccountId:result.winnerAccountId,receiptDigest:digest,players};
  rows.set(matchId,done);settled++;return done;
 },
 async read(matchId){return rows.get(matchId)??null;}
};
const tickets=new Map();
const canReport=(accountId,matchId)=>{
 const row=rows.get(matchId);
 return row?.state==='rated'&&row.players.some(player=>player.accountId===accountId);
};
const keyOf=(accountId,matchId)=>JSON.stringify([accountId,matchId]);
const rankedReview={
 async mine(accountId,matchId){
  const ticket=tickets.get(keyOf(accountId,matchId))??null;
  return {canSubmit:canReport(accountId,matchId)&&ticket===null,ticket};
 },
 async submit(accountId,matchId,reason){
  const me=await rankedReview.mine(accountId,matchId);
  if(!me.canSubmit)return me;
  const ticket={reason,status:'open',createdAt:1_791_000_000_000};
  tickets.set(keyOf(accountId,matchId),ticket);
  return {canSubmit:false,ticket};
 },
};
const rankedPlayRuntime=makeRankedPlayRuntime({ledger,seasonId:'synthetic-browser-1',makeSeed:()=>819});
const app=makeUnifiedServer({dbPath,localRanked:true,rankedPlayRuntime,
 ...(process.argv[3]==='enabled'?{rankedReview}:{}),
 rankedReadProfile:({id,name})=>users.has(name)?({
  accountId:id,...(ratings.get(id)??{rating:1000,revision:0}),eligiblePriorMatches:name==='RankNinePrior'?9:10,allowed:true,
 }):null
});
const commands=createInterface({input:process.stdin,crlfDelay:Infinity});
let stopping;
function stop(){
 commands.close();
 return stopping??=app.stop().catch(()=>{process.exitCode=1;});
}
commands.on('line',line=>{
 if(line==='count'){print({settled,started:rows.size,tickets:tickets.size});return;}
 // No HTTP operator endpoint; only this fixture's parent can resolve a
 // known synthetic reporter's sole open ticket.
 const input=/^decision ([1-9][0-9]{0,8}) (reviewed_no_change|needs_escalation)$/.exec(line);
 if(input){
  const [,account,status]=input,id=Number(account);
  const own=[...tickets].filter(([key,ticket])=>JSON.parse(key)[0]===id&&ticket.status==='open');
  if(own.length===1){
   const [key,ticket]=own[0];
   tickets.set(key,{...ticket,status:'reviewed',decision:status,resolvedAt:ticket.createdAt+1000});
   print({status});return;
  }
 }
 print({error:'invalid_fixture_command'});
});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
print({origin:'http://127.0.0.1:'+app.address().port});
