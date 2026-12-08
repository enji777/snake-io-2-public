import {RANKED_RULES} from '../../online/ranked-policy.mjs';

const integer=Number.isSafeInteger;
const fields=['accountId','rating','revision','eligiblePriorMatches','allowed'];
const select='SELECT snake_lab.read_ranked_admission_v1($1::bigint) AS value';

/**
 * Read only the account id already resolved from an authenticated session
 * by the caller. Do not forward a user-supplied account id or count. The SQL
 * function returns a consistent snapshot without creating a rating row.
 */
export function makeRankedAdmission(queryable){
 if(typeof queryable?.query!=='function')throw TypeError('ranked_admission_query_required');
 return Object.freeze({
  async read(accountId){
   if(!integer(accountId)||accountId<1)throw TypeError('invalid_ranked_account');
   const {rows}=await queryable.query(select,[accountId]);
   const value=rows?.length===1?rows[0].value:undefined;
   if(value===null)throw Error('ranked_account_required');
   const cap=RANKED_RULES.eligiblePriorMatches;
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||
     !fields.every(k=>Object.hasOwn(value,k))||value.accountId!==accountId||
     !integer(value.rating)||Math.abs(value.rating)>1_000_000_000||
     !integer(value.revision)||value.revision<0||
     !integer(value.eligiblePriorMatches)||value.eligiblePriorMatches<0||value.eligiblePriorMatches>cap||
     value.allowed!==(value.eligiblePriorMatches===cap))throw Error('ranked_admission_unavailable');
   return Object.freeze({...value});
  },
 });
}
