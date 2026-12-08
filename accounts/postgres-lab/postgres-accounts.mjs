import {assertPostgresStarterProfile,STARTER_PROFILE_MISMATCH} from './account-economy-fence.mjs';
import {PUBLIC_ACCOUNT_PROFILE,requireDemoAccountEconomyProfile,resolveAccountEconomyProfile} from '../account-economy-profile.mjs';
import {DAILY_REWARD_POLICY} from '../match-final.mjs';
import {DAILY_REWARD_LIMIT,DAILY_REWARD_PER_MATCH} from '../economy-policy.mjs';
import {makeAccountHttp,fail} from '../http-shared.mjs';
import {purchasePriceError} from '../purchase-guard.mjs';
import {PASSWORD_KDF,sameVerifiedPassword} from '../password-kdf.mjs';
import {makeMatchStore} from './match-store.mjs';
import {MATCH_HISTORY_PAGE_SIZE} from '../match-history-cursor.mjs';
import {observePostgresPool} from './pool-lifecycle.mjs';
import {assertLocalPostgresClanSchema,checkLocalPostgresClanOptions,makeLocalPostgresClanHttp} from './postgres-clans.mjs';
import {brandLocalPostgresClanAdapter} from './clans-capability.mjs';
import {assertPostgresClanScrimmageSchema} from './clan-scrimmage-postgres.mjs';

async function preflightLocalClans(pool,options){
 checkLocalPostgresClanOptions(options);
 const c=await pool.connect();let destroy;
 try{
  await c.query('BEGIN READ ONLY');
  await c.query("SET LOCAL statement_timeout='2s'");
  await assertLocalPostgresClanSchema(c);
  if(options.clanScrimmageEnabled===true)await assertPostgresClanScrimmageSchema(c);
 }finally{
  try{await c.query('ROLLBACK');}catch(error){destroy=error;}
  c.release(destroy);
 }
}

export function makePostgresAccounts(pool,options={}){
 if(options.clansEnabled===true||options.clanScrimmageEnabled===true)throw Error('postgres_clans_require_checked_adapter');
 requireDemoAccountEconomyProfile(options.accountEconomyProfile);
 return makeAccountsUsingPool(pool,options,observePostgresPool(pool,{
  timeoutMs:options.poolShutdownTimeoutMs,onError:options.onError
 }));
}

// Explicit schema-verifying native lab path without a match-authority claim.
export async function openLocalPostgresClanAccounts(pool,options={}){
 if(options.clansEnabled!==true)throw Error('postgres_clans_opt_in_required');
 requireDemoAccountEconomyProfile(options.accountEconomyProfile);
 checkLocalPostgresClanOptions(options);
 const lifetime=observePostgresPool(pool,{
  timeoutMs:options.poolShutdownTimeoutMs,onError:options.onError
 });
 try{
  await preflightLocalClans(pool,options);
  return makeAccountsUsingPool(pool,options,lifetime,true);
 }catch(error){
  await lifetime.close().catch(()=>{});
  throw error;
 }
}

function makeAccountsUsingPool(pool,options,lifetime,clansVerified=false){
 const economy=resolveAccountEconomyProfile(options.accountEconomyProfile);
 const run=async(client,sql,values=[])=>client.query(sql,values);
 const one=async(client,sql,values=[])=>((await run(client,sql,values)).rows[0]??null);
 const tx=async work=>{
  const c=await pool.connect();let broken;
  const connectionLost=error=>{broken=error??true;};
  c.on?.('error',connectionLost);
  try {
   await c.query('BEGIN');
   const result=await work(c);await c.query('COMMIT');return result;
  }catch(error){
   if(!broken)try{await c.query('ROLLBACK');}catch(e){broken=e;}
   throw error;
  }finally{try{c.release(broken);}finally{c.off?.('error',connectionLost);}}
 };
 const nameSql='SELECT id::float8 AS id,salt,verifier,password_kdf,auth_epoch FROM snake_lab.account_profile WHERE name_key=$1';
 const findName=key=>one(pool,nameSql,[key]);
 async function profile(id,client=pool){
  // One statement, so balance, inventory and settled history share one MVCC snapshot.
  const row=await one(client,`
   SELECT a.id::float8 AS id,a.name,p.balance,a.equipped,
     coalesce((SELECT json_agg(c.item ORDER BY c.item)
       FROM snake_lab.owned_cosmetic c WHERE c.account_id=a.id),'[]'::json) AS inventory,
     coalesce((SELECT json_agg(h ORDER BY h.time DESC,h.match_id DESC)
       FROM (SELECT m.match_id,m.coins,m.arena,r.payload::jsonb->>'cause' AS cause,
         (extract(epoch from m.recorded_at)*1000)::bigint AS time,
         jsonb_array_length(r.payload::jsonb->'ranking') AS players,
         m.rank::int,m.score::int,m.reason
         FROM snake_lab.match_history m JOIN snake_lab.match_receipts r USING(match_id)
         WHERE m.player_id=a.id ORDER BY m.recorded_at DESC,m.match_id DESC LIMIT 20) h),'[]'::json) AS history
     ${options.durableMatchStatus?`,
     coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
       'arena',s.item->>'arena','startedAt',(s.item->>'startedAt')::bigint,'state',s.item->>'state',
       'reason',s.item->>'reason','score',(s.item->>'score')::int,'rank',(s.item->>'rank')::int,
       'players',(s.item->>'players')::int,
       'payoutDelayed',CASE WHEN pending.attempts>=1${options.blockedRewardStatus===true?' AND NOT pending.blocked':''} THEN true END
       ${options.blockedRewardStatus===true?", 'payoutBlocked',CASE WHEN pending.blocked THEN true END":''}
     )) ORDER BY (s.item->>'startedAt')::bigint DESC,s.item->>'id' DESC)
       FROM snake_lab.recent_timed_matches_v1(a.id,true) AS s(item)
       LEFT JOIN LATERAL (
         SELECT receipt.attempts${options.blockedRewardStatus===true?', receipt.ops_block_reason IS NOT NULL AS blocked':''}
         FROM snake_lab.match_receipts receipt
         -- The lifecycle view is already scoped to a.id. Also match its
         -- exact pending receipt, arena, cause, and participant award.
         WHERE s.item->>'state'='final' AND s.item->'payout'->>'state'='queued'
           AND receipt.match_id=s.item->>'id' AND receipt.settled_at IS NULL
           AND receipt.payload::jsonb->>'arena'=s.item->>'arena'
           AND receipt.payload::jsonb->>'cause'=s.item->>'cause'
           AND receipt.payload::jsonb @> jsonb_build_object('awards',jsonb_build_array(jsonb_build_object('userId',a.id)))
       ) pending ON true),'[]'::jsonb) AS "pendingMatches"`:''}
 FROM snake_lab.account_profile a JOIN snake_lab.players p USING(id) WHERE a.id=$1`,[id]);
  if(!row)fail(401,'login_required');
  const {history,...rest}=row;
  return {...rest,...(economy.name===PUBLIC_ACCOUNT_PROFILE?{
   earningRules:{mode:'timed',maxPerMatch:DAILY_REWARD_PER_MATCH,maxPerUtcDay:DAILY_REWARD_LIMIT}
  }:{}),recentMatches:history.map(({match_id,reason,...entry})=>reason==='paid'?entry:{...entry,reason})};
 }
 async function putSession(c,id,session){
  if(session.old)await run(c,'DELETE FROM snake_lab.login_session WHERE digest=$1',[session.old]);
  await run(c,'INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,$2,$3)',[session.hash,id,session.expires]);
 }
 async function register({name,key,salt,verifier,password_kdf,session}){
  try{
   return await tx(async c=>{
    try{await assertPostgresStarterProfile(c,economy.name);}
    catch(error){if(error.message===STARTER_PROFILE_MISMATCH)fail(503,STARTER_PROFILE_MISMATCH);throw error;}
    const {id}=await one(c,"SELECT nextval('snake_lab.account_ids')::float8 AS id");
    await run(c,'INSERT INTO snake_lab.players(id,balance) VALUES($1,$2)',[id,economy.starterBalance]);
    await run(c,'INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,password_kdf,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,name,key,salt,verifier,password_kdf,session.at]);
    await run(c,"INSERT INTO snake_lab.account_event(account_id,event_key,delta,time_ms) VALUES($1,'starter',$2,$3)",[id,economy.starterBalance,session.at]);
    await putSession(c,id,session);return id;
   });
  }catch(error){
   if(error.code==='23505'&&error.constraint==='account_profile_name_key_key')fail(409,'username_unavailable');
   throw error;
  }
 }
 const store={
  lookupName:findName,
  lookupSession:(hash,now)=>one(pool,`SELECT a.id::float8 AS id,a.name FROM snake_lab.login_session s
    JOIN snake_lab.account_profile a ON a.id=s.account_id WHERE s.digest=$1 AND s.expires_at>$2`,[hash,now]),
  lookupIdentity:(hash,now)=>one(pool,`SELECT a.id::float8 AS id,c.item AS skin
    FROM snake_lab.login_session s JOIN snake_lab.account_profile a ON a.id=s.account_id
    LEFT JOIN snake_lab.owned_cosmetic c ON c.account_id=a.id AND c.item=a.equipped
    WHERE s.digest=$1 AND s.expires_at>$2`,[hash,now]),
  dropSession:hash=>run(pool,'DELETE FROM snake_lab.login_session WHERE digest=$1',[hash]),
  rotateSession:(key,prior,session)=>tx(async c=>{
   const current=await one(c,nameSql+' FOR UPDATE',[key]);
   if(!sameVerifiedPassword(prior,current)||prior.auth_epoch!==current.auth_epoch)fail(401,'invalid_credentials');
   if(current.password_kdf===null)await run(c,'UPDATE snake_lab.account_profile SET password_kdf=$2 WHERE id=$1',[prior.id,PASSWORD_KDF]);
   await putSession(c,prior.id,session);
  }),
  revokeSessions:(id,hash,now)=>tx(async c=>{
   // Same account lock as password-verified login. Consume the requesting
   // live session in this transaction instead of requiring UPDATE privileges
   // on login_session. A concurrent ordinary logout can win only once.
   const account=await one(c,'SELECT 1 FROM snake_lab.account_profile WHERE id=$1 FOR UPDATE',[id]);
   if(!account)fail(401,'login_required');
   const session=await one(c,'DELETE FROM snake_lab.login_session WHERE account_id=$1 AND digest=$2 AND expires_at>$3 RETURNING 1',[id,hash,now()]);
   if(!session)fail(401,'login_required');
   await run(c,'UPDATE snake_lab.account_profile SET auth_epoch=auth_epoch+1 WHERE id=$1',[id]);
   await run(c,'DELETE FROM snake_lab.login_session WHERE account_id=$1',[id]);
  }),
  profile,register,
  async history(id,before,arena=null){
   // The view includes only settled outcomes. Keep finish time at the same
   // integral millisecond precision as the profile DTO and sort ASCII IDs
   // identically to SQLite even on a cluster with a different locale.
   const values=[id];
   const biome=arena===null?'':`AND m.arena=$${values.push(arena)}::text`;
   const where=before?
    `AND (h.time,h.match_id COLLATE "C")<($${values.push(before.time)}::bigint,$${values.push(before.id)}::text COLLATE "C")`:'';
   const cap='$'+values.push(MATCH_HISTORY_PAGE_SIZE+1);
   const {rows}=await run(pool,`
    SELECT h.match_id,h.time,h.coins,h.arena,r.payload::jsonb->>'cause' AS cause,
     jsonb_array_length(r.payload::jsonb->'ranking') AS players,h.rank::int,h.score::int,h.reason
    FROM (
     SELECT m.match_id,m.coins,m.arena,(extract(epoch from m.recorded_at)*1000)::bigint AS time,
      m.rank,m.score,m.reason
     FROM snake_lab.match_history m WHERE m.player_id=$1 ${biome}
    ) h JOIN snake_lab.match_receipts r USING(match_id)
    WHERE true ${where}
    ORDER BY h.time DESC,h.match_id COLLATE "C" DESC LIMIT ${cap}`,values);
   return rows.map(({match_id,time,reason,...result})=>{
    const finish=Number(time),match={...result,time:finish,...(reason&&reason!=='paid'?{reason}:{})};
    return {position:{time:finish,id:match_id},match};
   });
  },
  buy:(id,item,key,at,expectedPrice)=>tx(async c=>{
   // Same wallet row lock as settlement; no reads of a stale balance.
   const wallet=await one(c,'SELECT balance FROM snake_lab.players WHERE id=$1 FOR UPDATE',[id]);
   if(!wallet)fail(401,'login_required');
   const event='purchase:'+key;
   const previous=await one(c,'SELECT item,delta FROM snake_lab.account_event WHERE account_id=$1 AND event_key=$2',[id,event]);
   const priceError=purchasePriceError(expectedPrice,item,previous);
   if(priceError)fail(409,priceError);
   if(previous)return {...await profile(id,c),applied:false};
   if(await one(c,'SELECT 1 FROM snake_lab.owned_cosmetic WHERE account_id=$1 AND item=$2',[id,item.id]))fail(409,'already_owned');
   if(wallet.balance<item.price)fail(409,'insufficient_coins');
   await run(c,'INSERT INTO snake_lab.owned_cosmetic(account_id,item) VALUES($1,$2)',[id,item.id]);
   await run(c,'INSERT INTO snake_lab.account_event(account_id,event_key,delta,item,time_ms) VALUES($1,$2,$3,$4,$5)',[id,event,-item.price,item.id,at]);
   await run(c,'UPDATE snake_lab.players SET balance=balance-$2 WHERE id=$1',[id,item.price]);
   return {...await profile(id,c),applied:true};
  }),
  equip:(id,item)=>tx(async c=>{
   if(item!==null&&!await one(c,'SELECT 1 FROM snake_lab.owned_cosmetic WHERE account_id=$1 AND item=$2',[id,item]))fail(409,'not_owned');
   await run(c,'UPDATE snake_lab.account_profile SET equipped=$2 WHERE id=$1',[id,item]);
   return profile(id,c);
  })
 };
 const worker=makeMatchStore(pool);let draining=false,closing=false;
 store.matchMethods={
  enqueueMatch:worker.record,
  rewardPolicy:DAILY_REWARD_POLICY,
  async drainMatchOutbox(limit=12){
   if(draining||closing)return 0;
   draining=true;
   try{
    let count=0;
    for(let i=0;i<limit&&!closing;i++){
     const next=await worker.next();
     if(next===null)break;
     if(next===''){options.onError?.(new Error('match_settlement_deferred'));continue;}
     count++;
    }
    if(!closing)await run(pool,'DELETE FROM snake_lab.login_session WHERE digest IN (SELECT digest FROM snake_lab.login_session WHERE expires_at<=$1 LIMIT 50)',[(options.now??Date.now)()]);
    return count;
   }finally{draining=false;}
  },
  close(){closing=true;return lifetime.close();}
 };
 const account=makeAccountHttp(store,options);
 if(!clansVerified)return account;
 const handleClan=makeLocalPostgresClanHttp(tx,options);
 return brandLocalPostgresClanAdapter({...account,async handle(req,res){
  return await handleClan(req,res)||account.handle(req,res);
 }},{scrimmage:options.clanScrimmageEnabled===true});
}

// Opt-in adapter for schema owners who have applied lifecycle-v1.sql.
// Construction completes before the HTTP server can accept a paid start.
export async function openDurablePostgresAccounts(pool,options={},observedPool){
 resolveAccountEconomyProfile(options.accountEconomyProfile);
 if(typeof options.onAuthorityLost!=='function')throw TypeError('authority_loss_supervisor_required');
 // An existing idle client cannot be discovered through pg-pool public
 // events. A fresh, dedicated pool is part of the opt-in owner contract.
 if(Number.isInteger(pool.totalCount)&&pool.totalCount!==0)throw RangeError('durable_pg_pool_must_be_fresh');
 const lifetime=observedPool??observePostgresPool(pool,{
  timeoutMs:options.poolShutdownTimeoutMs,onError:options.onError
 });
 if(options.clanScrimmageEnabled===true&&options.clansEnabled!==true)throw Error('postgres_clan_challenges_require_clans');
 if(options.clansEnabled===true)await preflightLocalClans(pool,options);
 const {claimPostgresMatchAuthority}=await import('./match-authority.mjs');
 const authority=await claimPostgresMatchAuthority(pool,options);
 let base;
 try{base=makeAccountsUsingPool(pool,{...options,durableMatchStatus:true},lifetime,options.clansEnabled===true);}
 catch(error){authority.close();throw error;}
 let closed;
 const durable={...base,beginTimedMatch:authority.start,abortTimedStart:authority.abort,commitTimedFinal:authority.finalize,
  ...(typeof options.ownedLocalRecoveryAuth==='function'?{ownedLocalRecoveryAvailable:()=>authority.available()}:{}),
  async handle(req,res){
   const path=(req.url||'').split('?',1)[0];
   const send=(status,value)=>{
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(value));
   };
   if(!authority.available()){send(503,{error:'authority_lost'});return true;}
   if(path!=='/api/account/matches'||req.method!=='GET')return base.handle(req,res);
   try{
    const player=await base.sessionUser(req);
    if(!player){send(401,{error:'login_required'});return true;}
    const result=await pool.query('SELECT snake_lab.recent_timed_matches_v1($1) AS item',[player.id]);
    send(200,{matches:result.rows.map(row=>row.item)});
   }catch(error){options.onError?.(error);send(500,{error:'internal_error'});}
   return true;
  },
  close(){
   return closed??=(async()=>{try{authority.close();}finally{await base.close();}})();
  }
 };
 return options.clansEnabled===true?brandLocalPostgresClanAdapter(durable,{scrimmage:options.clanScrimmageEnabled===true}):durable;
}
