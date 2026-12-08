export const RANKED_REVIEW_REASONS=Object.freeze(['connection','result','conduct']);
export const RANKED_REVIEW_DECISIONS=Object.freeze(['reviewed_no_change','needs_escalation']);
export const RANKED_REVIEW_WINDOW_MS=86_400_000;

const match=/^rank_[A-Za-z0-9_-]{8,75}$/;
const shape=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===expected.length&&expected.every(key=>Object.hasOwn(value,key));
const validReason=value=>RANKED_REVIEW_REASONS.includes(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<=253402300799999;
const fail=code=>{throw Error(code);};

function validate(accountId,matchId){
 if(!Number.isSafeInteger(accountId)||accountId<1||typeof matchId!=='string'||!match.test(matchId))
  throw TypeError('invalid_ranked_review');
}
function projection(value){
 if(!shape(value,['canSubmit','ticket'])||typeof value.canSubmit!=='boolean')fail('ranked_review_unavailable');
 const ticket=value.ticket;
 if(ticket===null)return Object.freeze({canSubmit:value.canSubmit,ticket:null});
 const reviewed=ticket?.status==='reviewed';
 if(value.canSubmit||!shape(ticket,reviewed?['reason','status','createdAt','decision','resolvedAt']:
      ['reason','status','createdAt'])||!validReason(ticket.reason)||!time(ticket.createdAt)||
    (reviewed?(!RANKED_REVIEW_DECISIONS.includes(ticket.decision)||!time(ticket.resolvedAt)||ticket.resolvedAt<ticket.createdAt):
      ticket.status!=='open'))fail('ranked_review_unavailable');
 return Object.freeze({canSubmit:false,ticket:Object.freeze({reason:ticket.reason,status:ticket.status,createdAt:ticket.createdAt,
    ...(reviewed?{decision:ticket.decision,resolvedAt:ticket.resolvedAt}:{})})});
}

/**
 * A server caller must resolve accountId from the authenticated session;
 * neither caller-supplied account identity nor free text is a supported API.
 * Provides intake/store only; never alters matches, ratings or wallets.
 */
export function makeRankedReview(queryable){
 if(typeof queryable?.query!=='function')throw TypeError('ranked_review_query_required');
 const call=async(query,args)=>{
  const {rows}=await queryable.query(query,args);
  return projection(rows?.length===1?rows[0].value:undefined);
 };
 return Object.freeze({
  async mine(accountId,matchId){
   validate(accountId,matchId);
   return call('SELECT snake_lab.read_ranked_review_v1($1::bigint,$2::text) AS value',[accountId,matchId]);
  },
  async submit(accountId,matchId,reason){
   validate(accountId,matchId);
   if(!validReason(reason))throw TypeError('invalid_ranked_review');
   const result=await call('SELECT snake_lab.submit_ranked_review_v1($1::bigint,$2::text,$3::text) AS value',
    [accountId,matchId,reason]);
   if(result.ticket?.reason!==reason)fail('ranked_review_unavailable');
   return result;
  },
 });
}
