export const RANKED_BOARD_MAX_OFFSET=1000;
export const RANKED_BOARD_MAX_PAGE=25;
export const RANKED_BOARD_SEASON_MIN=10;

const whole=Number.isSafeInteger;
const between=(value,lo,hi)=>whole(value)&&value>=lo&&value<=hi;
const keys=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===expected.length&&expected.every(key=>Object.hasOwn(value,key));
const season=/^[A-Za-z0-9_-]{1,64}$/;
const aliasCharacters=/^[\p{L}\p{Nd} _-]+$/u;
const aliasHasLetterOrDigit=/[\p{L}\p{Nd}]/u;
const rowKeys=['place','displayName','rating','played','updatedAt'];
const fail=code=>{throw Error(code);};

export function rankDisplayAlias(value){
 if(value===null)return null;
 if(typeof value!=='string'||value.length>256)fail('invalid_ranked_alias');
 const alias=value.normalize('NFC').trim();
 if(!between([...alias].length,3,24)||!aliasCharacters.test(alias)||!aliasHasLetterOrDigit.test(alias))
   fail('invalid_ranked_alias');
 return alias;
}

function safeAlias(value){
 if(value===null)return true;
 try{return typeof value==='string'&&rankDisplayAlias(value)===value;}catch{return false;}
}

/**
 * The caller resolves the signed account from its session before calling mine
 * or setAlias. The board exposes only opted-in aliases. Offset pages describe
 * a live season, not an immutable archived snapshot across separate reads.
 */
export function makeRankedBoard(queryable){
 if(typeof queryable?.query!=='function')throw TypeError('ranked_board_query_required');
 const call=async(query,args)=>{
   const {rows}=await queryable.query(query,args);
   return rows?.length===1?rows[0].value:undefined;
 };
 function checkAccount(id){
   if(!whole(id)||id<1)throw TypeError('invalid_ranked_account');
 }
 function own(value){
   if(value===null)fail('ranked_account_required');
   if(!keys(value,['alias'])||!safeAlias(value.alias))fail('ranked_board_unavailable');
   return Object.freeze({alias:value.alias});
 }
 return Object.freeze({
  async mine(accountId){
   checkAccount(accountId);
   return own(await call('SELECT snake_lab.read_ranked_board_alias_v1($1::bigint) AS value',[accountId]));
  },
  async setAlias(accountId,value){
   checkAccount(accountId);
   const alias=rankDisplayAlias(value);
   const ownAlias=own(await call('SELECT snake_lab.set_ranked_board_alias_v1($1::bigint,$2::text) AS value',[accountId,alias]));
   if(ownAlias.alias!==alias)fail('ranked_board_unavailable');
   return ownAlias;
  },
  async page(seasonId,{offset=0,limit=10}={}){
   if(typeof seasonId!=='string'||!season.test(seasonId)||!between(offset,0,RANKED_BOARD_MAX_OFFSET)||
     !between(limit,1,RANKED_BOARD_MAX_PAGE))throw TypeError('invalid_ranked_board_page');
   const value=await call('SELECT snake_lab.read_ranked_board_v1($1::text,$2::integer,$3::integer) AS value',
     [seasonId,offset,limit]);
   if(!keys(value,['rows','nextOffset'])||!Array.isArray(value.rows)||value.rows.length>limit||
     (value.nextOffset!==null&&(value.rows.length!==limit||value.nextOffset!==offset+limit||
       value.nextOffset>RANKED_BOARD_MAX_OFFSET)))fail('ranked_board_unavailable');
   let last=null;
   const aliases=new Set();
   const rows=Array.from(value.rows,row=>{
    if(!keys(row,rowKeys)||!between(row.place,1,Number.MAX_SAFE_INTEGER)||typeof row.displayName!=='string'||
      !safeAlias(row.displayName)||aliases.has(row.displayName)||!between(row.rating,-1_000_000_000,1_000_000_000)||
      !between(row.played,RANKED_BOARD_SEASON_MIN,Number.MAX_SAFE_INTEGER)||
      (row.updatedAt!==null&&!between(row.updatedAt,0,253402300799999))||
      (last&&(row.rating>last.rating||
        (row.rating===last.rating?row.place!==last.place:row.place<=last.place))))fail('ranked_board_unavailable');
    last=row;aliases.add(row.displayName);
    return Object.freeze({place:row.place,displayName:row.displayName,rating:row.rating,played:row.played,updatedAt:row.updatedAt});
   });
   return Object.freeze({rows:Object.freeze(rows),nextOffset:value.nextOffset});
  },
 });
}
