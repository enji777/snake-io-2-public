import {RANKED_REVIEW_REASONS,RANKED_REVIEW_DECISIONS} from './ranked-review.mjs';
export {RANKED_REVIEW_DECISIONS};
export const RANKED_REVIEW_CASE_DEFAULT_LIMIT=20;
export const RANKED_REVIEW_CASE_MAX_LIMIT=50;

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const match=/^rank_[A-Za-z0-9_-]{8,75}$/;
const fields=['caseId','matchId','reason','status','createdAt','decision','resolvedAt'];
const shape=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===expected.length&&expected.every(key=>Object.hasOwn(value,key));
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<=253402300799999;
const isCaseId=value=>typeof value==='string'&&uuid.test(value);
const fail=code=>{throw Error(code);};

function operatorCase(row,status){
 if(!shape(row,fields)||!isCaseId(row.caseId)||typeof row.matchId!=='string'||!match.test(row.matchId)||
    !RANKED_REVIEW_REASONS.includes(row.reason)||row.status!==status||!time(row.createdAt)||
    (status==='open'?(row.decision!==null||row.resolvedAt!==null):
      (!RANKED_REVIEW_DECISIONS.includes(row.decision)||!time(row.resolvedAt)||row.resolvedAt<row.createdAt)))
   fail('ranked_review_ops_unavailable');
 return Object.freeze({...row});
}

/** Use only a separately authenticated named operator's database client.
 * This adapter never accepts a caller-supplied actor or game account ID. */
export function makeRankedReviewOps(queryable){
 if(typeof queryable?.query!=='function')throw TypeError('ranked_review_ops_query_required');
 const call=async(query,args)=>{
   const {rows}=await queryable.query(query,args);
   return rows?.length===1?rows[0].value:undefined;
 };
 return Object.freeze({
  async list({limit=RANKED_REVIEW_CASE_DEFAULT_LIMIT}={}){
   if(!Number.isSafeInteger(limit)||limit<1||limit>RANKED_REVIEW_CASE_MAX_LIMIT)
     throw TypeError('invalid_ranked_review_case_limit');
   const value=await call('SELECT snake_lab.list_ranked_review_cases_v1($1::integer) AS value',[limit]);
   if(!shape(value,['rows'])||!Array.isArray(value.rows)||value.rows.length>limit)
     fail('ranked_review_ops_unavailable');
   let last=-1;
   const seen=new Set(),rows=Array.from(value.rows,row=>{
     const item=operatorCase(row,'open');
     if(seen.has(item.caseId)||item.createdAt<last)fail('ranked_review_ops_unavailable');
     seen.add(item.caseId);last=item.createdAt;return item;
   });
   return Object.freeze({rows:Object.freeze(rows)});
  },
  async resolve(caseId,decision){
   if(!isCaseId(caseId)||!RANKED_REVIEW_DECISIONS.includes(decision))
     throw TypeError('invalid_ranked_review_resolution');
   const row=operatorCase(await call('SELECT snake_lab.resolve_ranked_review_case_v1($1::uuid,$2::text) AS value',
     [caseId,decision]),'reviewed');
   if(row.caseId!==caseId||row.decision!==decision)fail('ranked_review_ops_unavailable');
   return row;
  },
 });
}
