import {randomUUID} from 'node:crypto';
import {CLAN_SCRIMMAGE_TTL_MS} from '../clan-scrimmage-sqlite.mjs';

const lock=[617241510,1];
const username=/^[A-Za-z0-9_]{3,24}$/;
const tag=/^[A-Za-z0-9]{2,6}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const rosterLimit=20;
const maxPgId=9223372036854775807n;
const query=(c,sql,params=[])=>c.query(sql,params);
const first=async(c,sql,params=[])=>((await query(c,sql,params)).rows[0]??null);
const failDefault=(status,code)=>{throw Object.assign(Error(code),{status,code});};

export async function assertPostgresClanScrimmageSchema(c){
 try{
  const verified=await first(c,`
    SELECT m.version,
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_v1','INSERT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_v1','DELETE') AND
      pg_catalog.has_column_privilege('snake_lab.clan_scrimmage_v1','state','UPDATE') AND
      pg_catalog.has_column_privilege('snake_lab.clan_scrimmage_v1','accepted_at','UPDATE') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_hold_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_hold_v1','INSERT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_slot_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_scrimmage_slot_v1','INSERT') AS allowed
    FROM snake_lab.clan_scrimmage_contract_v1 m WHERE version=1
  `);
  if(verified?.version!==1||verified.allowed!==true)throw Error('scrimmage_contract');
  // Parse and privilege-check the complete shape without reading a roster.
  await c.query(`
    SELECT v.id,v.name,v.tag,v.owner_id,m.account_id,m.joined_at,m.membership_nonce,
           a.name_key,h.clan_id,h.challenge_id,
           c.id,c.proposer_clan,c.challenged_clan,c.proposer_leader,c.challenged_leader,
           c.state,c.created_at,c.expires_at,c.accepted_at,
           s.side,s.position,s.account_id,s.account_name,s.role,s.joined_at,s.membership_nonce
    FROM snake_lab.clan_v1 v,snake_lab.clan_member_v1 m,snake_lab.account_profile a,
         snake_lab.clan_scrimmage_v1 c,snake_lab.clan_scrimmage_hold_v1 h,snake_lab.clan_scrimmage_slot_v1 s
    WHERE false
  `);
 }catch{throw Error('postgres_clan_scrimmage_schema_not_ready');}
}

function canonicalAccount(id,fail){
 const value=typeof id==='string'?id:Number.isSafeInteger(id)?String(id):'';
 if(!/^[1-9][0-9]{0,18}$/.test(value)||BigInt(value)>maxPgId)fail(401,'login_required');
 return value;
}
function checkedTime(at){
 if(!Number.isSafeInteger(at)||at<0||at>Number.MAX_SAFE_INTEGER-CLAN_SCRIMMAGE_TTL_MS)
  throw RangeError('invalid_clan_scrimmage_clock');
 return at;
}
const currentClan=(c,id)=>first(c,`
 SELECT v.id,v.name,v.tag,v.owner_id::text
 FROM snake_lab.clan_member_v1 m JOIN snake_lab.clan_v1 v ON m.clan_id=v.id WHERE m.account_id=$1
`,[id]);
const byClanId=(c,id)=>first(c,'SELECT id,name,tag,owner_id::text FROM snake_lab.clan_v1 WHERE id=$1',[id]);
const byClanTag=(c,tagKey)=>first(c,'SELECT id,name,tag,owner_id::text FROM snake_lab.clan_v1 WHERE tag=$1',[tagKey]);
const byMemberId=(c,clan,id)=>first(c,`
 SELECT m.account_id::text,a.name,m.joined_at::text,m.membership_nonce
 FROM snake_lab.clan_member_v1 m JOIN snake_lab.account_profile a ON a.id=m.account_id
 WHERE m.clan_id=$1 AND m.account_id=$2
`,[clan,id]);
const byMemberName=(c,clan,name)=>first(c,`
 SELECT m.account_id::text,a.name,m.joined_at::text,m.membership_nonce
 FROM snake_lab.clan_member_v1 m JOIN snake_lab.account_profile a ON a.id=m.account_id
 WHERE m.clan_id=$1 AND a.name_key=$2
`,[clan,name]);
const scopedChallenge=(c,clan,at)=>first(c,`
 SELECT ch.id,ch.proposer_clan,ch.challenged_clan,ch.proposer_leader::text,ch.challenged_leader::text,
        ch.state,ch.expires_at::text,a.tag AS proposer_tag,b.tag AS challenged_tag
 FROM snake_lab.clan_scrimmage_hold_v1 h
 JOIN snake_lab.clan_scrimmage_v1 ch ON ch.id=h.challenge_id
 JOIN snake_lab.clan_v1 a ON a.id=ch.proposer_clan JOIN snake_lab.clan_v1 b ON b.id=ch.challenged_clan
 WHERE h.clan_id=$1 AND ch.expires_at>$2 AND h.clan_id IN (ch.proposer_clan,ch.challenged_clan)
`,[clan,at]);
const slots=async(c,id,side)=>(await query(c,`
 SELECT account_id::text,account_name,role,joined_at::text,membership_nonce
 FROM snake_lab.clan_scrimmage_slot_v1 WHERE challenge_id=$1 AND side=$2 ORDER BY position
`,[id,side])).rows;
const role=(clan,id)=>clan.owner_id===id?'owner':'member';

async function view(c,id,at){
 const clan=await currentClan(c,id);
 if(!clan)return {clan:null,roster:[],challenge:null};
 const {rows:roster}=await query(c,`
   SELECT a.name FROM snake_lab.clan_member_v1 m JOIN snake_lab.account_profile a ON a.id=m.account_id
   WHERE m.clan_id=$1 ORDER BY m.account_id!=$2,m.joined_at,m.account_id LIMIT $3
 `,[clan.id,clan.owner_id,rosterLimit]);
 const row=await scopedChallenge(c,clan.id,at);
 let challenge=null;
 if(row){
  const outgoing=row.proposer_clan===clan.id;
  const proposer=(await slots(c,row.id,'proposer')).map(s=>s.account_name);
  const challenged=(await slots(c,row.id,'challenged')).map(s=>s.account_name);
  if(proposer.length!==2||challenged.length!==(row.state==='ready'?2:0))
   throw Error('clan_scrimmage_roster_corrupt');
  challenge={id:row.id,state:row.state,outgoing,
   opponentTag:outgoing?row.challenged_tag:row.proposer_tag,
   ownRoster:outgoing?proposer:challenged,opponentRoster:outgoing?challenged:proposer,
   expiresAt:checkedTime(Number(row.expires_at)-CLAN_SCRIMMAGE_TTL_MS)+CLAN_SCRIMMAGE_TTL_MS};
 }
 return {clan:{name:clan.name,tag:clan.tag,role:role(clan,id)},roster,challenge};
}

// The account transport supplies an authenticated canonical account id and a
// single REPEATABLE READ (read-only) or mutation transaction checkout.
export function postgresClanScrimmageView(c,id,at){
 return view(c,canonicalAccount(id,failDefault),checkedTime(at));
}

async function currentOwner(c,id,fail){
 const clan=await currentClan(c,id);
 if(!clan||clan.owner_id!==id)fail(403,'clan_owner_required');
 return clan;
}
function pair(data,fail){
 const values=[data.first,data.second].map(value=>{
  if(typeof value!=='string'||!username.test(value.trim()))fail(400,'invalid_request');
  return value.trim().toLowerCase();
 });
 if(values[0]===values[1])fail(400,'invalid_request');
 return values;
}
function reference(value,fail){
 if(typeof value!=='string'||!uuid.test(value))fail(400,'invalid_request');
 return value;
}
async function resolveNames(c,clan,names,unavailable){
 const players=[];
 for(const name of names)players.push(await byMemberName(c,clan.id,name));
 if(players.some(p=>!p)||players[0].account_id===players[1].account_id)unavailable();
 return players;
}
async function writeSlots(c,id,side,clan,players){
 for(const [position,p] of players.entries())await query(c,`
  INSERT INTO snake_lab.clan_scrimmage_slot_v1
   (challenge_id,side,position,account_id,account_name,role,joined_at,membership_nonce)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)
 `,[id,side,position,p.account_id,p.name,role(clan,p.account_id),p.joined_at,p.membership_nonce]);
}
const actions={
 async create(c,id,at,data,fail,unavailable){
  const clan=await currentOwner(c,id,fail),names=pair(data,fail);
  if(typeof data.opponentTag!=='string'||!tag.test(data.opponentTag.trim()))fail(400,'invalid_request');
  const opposite=await byClanTag(c,data.opponentTag.trim().toUpperCase());
  if(!opposite||opposite.id===clan.id||!await byMemberId(c,opposite.id,opposite.owner_id))unavailable();
  // Bound routine cleanup without retaining stale reservations for the pair.
  await query(c,`DELETE FROM snake_lab.clan_scrimmage_v1 WHERE expires_at<=$1 AND id IN (
    SELECT challenge_id FROM snake_lab.clan_scrimmage_hold_v1 WHERE clan_id IN ($2,$3)
  )`,[at,clan.id,opposite.id]);
  if(await first(c,'SELECT 1 FROM snake_lab.clan_scrimmage_hold_v1 WHERE clan_id IN ($1,$2) LIMIT 1',
     [clan.id,opposite.id]))unavailable();
  const players=await resolveNames(c,clan,names,unavailable),key=randomUUID();
  await query(c,`INSERT INTO snake_lab.clan_scrimmage_v1
    (id,proposer_clan,challenged_clan,proposer_leader,challenged_leader,created_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[key,clan.id,opposite.id,id,opposite.owner_id,at,at+CLAN_SCRIMMAGE_TTL_MS]);
  await query(c,'INSERT INTO snake_lab.clan_scrimmage_hold_v1(clan_id,challenge_id) VALUES($1,$3),($2,$3)',
   [clan.id,opposite.id,key]);
  await writeSlots(c,key,'proposer',clan,players);
 },
 async accept(c,id,at,data,fail,unavailable){
  const clan=await currentOwner(c,id,fail),key=reference(data.id,fail),names=pair(data,fail);
  const row=await scopedChallenge(c,clan.id,at);
  if(row?.id!==key||row.challenged_clan!==clan.id||row.challenged_leader!==id)unavailable();
  const source=await byClanId(c,row.proposer_clan);
  if(!source||source.owner_id!==row.proposer_leader||!await byMemberId(c,source.id,source.owner_id)||
     !await first(c,'SELECT 1 FROM snake_lab.clan_scrimmage_hold_v1 WHERE clan_id=$1 AND challenge_id=$2',[source.id,key]))
   unavailable();
  if(row.state==='ready'){
   const accepted=await slots(c,key,'challenged');
   if(accepted.length!==2||accepted.some((p,i)=>p.account_name.toLowerCase()!==names[i]))unavailable();
   return;
  }
  const offered=await slots(c,key,'proposer');
  if(offered.length!==2)unavailable();
  for(const p of offered){
   const current=await byMemberId(c,source.id,p.account_id);
   if(!current||current.name!==p.account_name||current.joined_at!==p.joined_at||
      current.membership_nonce!==p.membership_nonce||role(source,p.account_id)!==p.role)unavailable();
  }
  const chosen=await resolveNames(c,clan,names,unavailable);
  await writeSlots(c,key,'challenged',clan,chosen);
  const ready=await query(c,"UPDATE snake_lab.clan_scrimmage_v1 SET state='ready',accepted_at=$2 WHERE id=$1 AND state='pending'",
   [key,at]);
  if(ready.rowCount!==1)unavailable();
 },
 async cancel(c,id,at,data,fail,unavailable){
  const clan=await currentOwner(c,id,fail),key=reference(data.id,fail);
  if((await scopedChallenge(c,clan.id,at))?.id!==key)unavailable();
  // A new leader can clear a stale reservation, but cannot accept on behalf
  // of a different pinned owner. There is no game or reward to invalidate.
  if((await query(c,'DELETE FROM snake_lab.clan_scrimmage_v1 WHERE id=$1',[key])).rowCount!==1)unavailable();
 },
};

// The caller owns the live transaction, authenticates the account before this
// call, and commits only after the operation returns. Reuse the same writer
// lock as membership/ownership changes so the checked roster cannot drift.
export async function mutatePostgresClanScrimmage(c,action,account,at,data,fail=failDefault){
 if(!Object.hasOwn(actions,action)||!data||typeof data!=='object')fail(400,'invalid_request');
 const id=canonicalAccount(account,fail);at=checkedTime(at);
 const unavailable=()=>fail(409,'clan_challenge_unavailable');
 await query(c,'SELECT pg_catalog.pg_advisory_xact_lock($1::int,$2::int)',lock);
 await query(c,`DELETE FROM snake_lab.clan_scrimmage_v1 WHERE id IN (
   SELECT id FROM snake_lab.clan_scrimmage_v1 WHERE expires_at<=$1 ORDER BY expires_at,id LIMIT 128
 )`,[at]);
 await actions[action](c,id,at,data,fail,unavailable);
 return view(c,id,at);
}
