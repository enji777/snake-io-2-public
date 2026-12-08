// Server-only adapter for the optional ranked ledger lab. The supplied
// client MUST hold the existing process-epoch authority lock. This module
// does not claim that lock, publish a route, or determine eligibility.
// It trusts the existing authoritative simulation to validate the ranked
// rule observations and hash the canonical evidence behind each decision.
const epochPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const matchPattern=/^rank_[A-Za-z0-9_-]{8,75}$/;
const seasonPattern=/^[A-Za-z0-9_-]{1,64}$/;
const digestPattern=/^[0-9a-f]{64}$/;
const safeAccount=value=>Number.isSafeInteger(value)&&value>0;
const matches=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const shape=(object,keys)=>object!==null&&typeof object==='object'&&!Array.isArray(object)&&
  Object.keys(object).length===keys.length&&keys.every(key=>Object.hasOwn(object,key));

export function makeRankedLedger(authorityClient,epoch){
 if(typeof authorityClient?.query!=='function'||!matches(epochPattern,epoch))throw TypeError('ranked_authority_required');
 const call=async(sql,argv)=>(await authorityClient.query(sql,[epoch,...argv])).rows[0].value;
 return Object.freeze({
  async start(input){
   const keys=['matchId','seasonId','accountIds'];
   if(!shape(input,keys))throw TypeError('invalid_ranked_start');
   const {matchId,seasonId,accountIds}=input;
   if(!matches(matchPattern,matchId)||!matches(seasonPattern,seasonId)||!Array.isArray(accountIds)||
      accountIds.length!==2||!safeAccount(accountIds[0])||!safeAccount(accountIds[1])||accountIds[0]===accountIds[1])
    throw TypeError('invalid_ranked_start');
   return call('SELECT snake_lab.begin_ranked_duel_v1($1,$2,$3,$4,$5) AS value',[matchId,seasonId,...accountIds]);
  },
  async settle(matchId,result,evidenceDigest){
   if(!matches(matchPattern,matchId)||!matches(digestPattern,evidenceDigest)||
      !shape(result,['kind','cause','winnerAccountId']))throw TypeError('invalid_ranked_receipt');
   const {kind,cause,winnerAccountId}=result;
   if(!['rated','void','aborted'].includes(kind)||typeof cause!=='string'||cause.length>32||
      (winnerAccountId!==null&&!safeAccount(winnerAccountId)))throw TypeError('invalid_ranked_receipt');
   return call('SELECT snake_lab.settle_ranked_duel_v1($1,$2,$3,$4,$5,$6) AS value',
    [matchId,kind,cause,winnerAccountId,evidenceDigest]);
  },
  async recoverAbandoned(){
   return call('SELECT snake_lab.recover_ranked_duels_v1($1) AS value',[]);
  },
  async read(matchId){
   if(!matches(matchPattern,matchId))throw TypeError('invalid_ranked_match');
   return call('SELECT snake_lab.read_ranked_duel_v1($1,$2) AS value',[matchId]);
  },
 });
}
