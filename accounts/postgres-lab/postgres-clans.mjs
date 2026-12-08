import {createHash,randomUUID} from 'node:crypto';
import {clanOriginAllowed,clanRequestKeys,clanRoute,CLAN_MEMBER_LIMIT,CLAN_INVITE_LIMIT,CLAN_INVITE_TTL} from '../clans-sqlite.mjs';
import {exactRecoveryBody} from '../recovery-http.mjs';
import {clanScrimmageRoute,clanScrimmageRequestKeys} from '../clan-scrimmage-sqlite.mjs';
import {postgresClanScrimmageView,mutatePostgresClanScrimmage} from './clan-scrimmage-postgres.mjs';

const lock=[617241510,1];
const userName=/^[A-Za-z0-9_]{3,24}$/;
const clanName=/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*[\p{L}\p{M}\p{N}]$/u;
const rawTag=/^[A-Za-z0-9]{2,6}$/;
const canonicalTag=/^[A-Z0-9]{2,6}$/;
const inviteId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const proxyHeader=key=>key==='forwarded'||key==='via'||key==='x-real-ip'||key.startsWith('x-forwarded-');
class ClanError extends Error{constructor(status,code){super(code);this.status=status;}}
const fail=(status,code)=>{throw new ClanError(status,code);};
const first=async(c,sql,params=[])=>((await c.query(sql,params)).rows[0]??null);
const query=(c,sql,params=[])=>c.query(sql,params);

export function checkLocalPostgresClanOptions(options){
 if(options.secureCookies===true||options.publicOrigin||options.stagingAccountCapability||
    options.ownedLocalRecoveryAuth)throw Error('postgres_clans_require_local_loopback');
}
export async function assertLocalPostgresClanSchema(c){
 try{
  const row=await first(c,`
    SELECT
      s.version,
      EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE
             conrelid='snake_lab.clan_v1'::regclass AND conname='clan_owner_is_member_v1'
             AND contype='f' AND condeferrable AND convalidated) AS owner_fk,
      pg_catalog.has_function_privilege('snake_lab.clan_lock_session_v1(text,bigint)','EXECUTE') AS lock_session,
      pg_catalog.has_table_privilege('snake_lab.clan_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_v1','INSERT') AND
      pg_catalog.has_column_privilege('snake_lab.clan_v1','owner_id','UPDATE') AND
      pg_catalog.has_table_privilege('snake_lab.clan_member_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_member_v1','INSERT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_member_v1','DELETE') AND
      pg_catalog.has_table_privilege('snake_lab.clan_invite_v1','SELECT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_invite_v1','INSERT') AND
      pg_catalog.has_table_privilege('snake_lab.clan_invite_v1','DELETE') AS allowed
    FROM snake_lab.clan_contract_v1 s WHERE version=1
  `);
  if(!row||row.version!==1||!row.owner_fk||!row.lock_session||!row.allowed)throw Error('clan_contract');
  // Parse and privilege-check the projection, current session lock and core
  // columns without reading any actual profiles, even on a populated lab.
  await c.query(`
    SELECT c.id,c.name,c.name_key,c.tag,c.owner_id,m.account_id,m.joined_at,
           i.id,i.recipient_id,i.expires_at,p.name_key
    FROM snake_lab.clan_v1 c,snake_lab.clan_member_v1 m,
         snake_lab.clan_invite_v1 i,snake_lab.account_profile p WHERE false
  `);
 }catch{throw Error('postgres_clans_schema_not_ready');}
}

const reply=(res,status,value,identity)=>{res.writeHead(status,{
 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
 ...(identity===undefined?{}:{'X-Snake-Account-Id':identity})
});res.end(JSON.stringify(value));};
const ownsLoopback=req=>req.socket?.localAddress==='127.0.0.1'&&req.socket.remoteAddress==='127.0.0.1'&&
 req.socket.encrypted!==true&&req.headers?.host==='127.0.0.1:'+req.socket.localPort&&
 !Object.keys(req.headers).some(proxyHeader);
const tokenHash=req=>{
 const cookies=String(req.headers.cookie??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith('snake_session='));
 if(cookies.length!==1||!/^snake_session=[a-f0-9]{64}$/.test(cookies[0]))fail(401,'login_required');
 return createHash('sha256').update(cookies[0].slice(14)).digest('hex');
};
async function readBody(req,keys){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')fail(415,'json_required');
 let length=0;const items=[];
 for await(const chunk of req){length+=chunk.length;if(length<=4096)items.push(chunk);}
 if(length>4096)fail(413,'body_too_large');
 return exactRecoveryBody(Buffer.concat(items),keys,fail);
}

const clanOf=(c,id)=>first(c,`
 SELECT v.id,v.name,v.tag,v.owner_id::text
 FROM snake_lab.clan_member_v1 m JOIN snake_lab.clan_v1 v ON m.clan_id=v.id WHERE m.account_id=$1
`,[id]);
const memberOf=(c,id)=>first(c,'SELECT clan_id FROM snake_lab.clan_member_v1 WHERE account_id=$1',[id]);
const accountByName=(c,key)=>first(c,'SELECT id::text FROM snake_lab.account_profile WHERE name_key=$1',[key]);
const addMember=(c,id,clan,at)=>query(c,
 'INSERT INTO snake_lab.clan_member_v1(account_id,clan_id,joined_at) VALUES($1,$2,$3)',[id,clan,at]);
const clearInvitations=(c,id)=>query(c,'DELETE FROM snake_lab.clan_invite_v1 WHERE recipient_id=$1',[id]);
async function view(c,id,at){
 const clan=await clanOf(c,id);
 if(!clan){
  const {rows:invites}=await query(c,`
    SELECT i.id,v.name,v.tag FROM snake_lab.clan_invite_v1 i JOIN snake_lab.clan_v1 v ON v.id=i.clan_id
    WHERE i.recipient_id=$1 AND i.expires_at>$2 ORDER BY i.expires_at DESC,i.id LIMIT $3
  `,[id,at,CLAN_INVITE_LIMIT]);
  return {clan:null,invites};
 }
 const {rows:members}=await query(c,`
    SELECT a.name,CASE WHEN m.account_id=$2 THEN 'owner' ELSE 'member' END AS role
    FROM snake_lab.clan_member_v1 m JOIN snake_lab.account_profile a ON a.id=m.account_id
    WHERE m.clan_id=$1 ORDER BY m.account_id!=$2,m.joined_at,m.account_id LIMIT $3
 `,[clan.id,clan.owner_id,CLAN_MEMBER_LIMIT]);
 return {clan:{name:clan.name,tag:clan.tag,role:clan.owner_id===id?'owner':'member',members},invites:[]};
}
async function ensureSpace(c,id){
 const {n}=await first(c,'SELECT count(*)::integer AS n FROM snake_lab.clan_member_v1 WHERE clan_id=$1',[id]);
 if(n>=CLAN_MEMBER_LIMIT)fail(409,'clan_full');
}
async function manage(c,id,at,data,transfer){
 const clan=await clanOf(c,id);
 if(!clan||clan.owner_id!==id)fail(403,'clan_owner_required');
 if(!canonicalTag.test(data.tag)||!userName.test(data.username))fail(400,'invalid_request');
 if(clan.tag!==data.tag)fail(409,'clan_membership_changed');
 const target=await accountByName(c,data.username.toLowerCase());
 if(target?.id===id)fail(400,'invalid_request');
 const targetMembership=target&&await memberOf(c,target.id);
 if(targetMembership?.clan_id!==clan.id)fail(409,'clan_membership_changed');
 if(transfer)await query(c,'UPDATE snake_lab.clan_v1 SET owner_id=$1 WHERE id=$2',[target.id,clan.id]);
 else await query(c,'DELETE FROM snake_lab.clan_member_v1 WHERE account_id=$1 AND clan_id=$2',[target.id,clan.id]);
}
const actions={
 async create(c,id,at,data){
  const name=data.name.normalize('NFC').trim().replace(/ +/g,' '),tag=data.tag.trim();
  if(Array.from(name).length<3||Array.from(name).length>32||!clanName.test(name))fail(400,'invalid_clan_name');
  if(!rawTag.test(tag))fail(400,'invalid_clan_tag');
  const nameKey=name.toLowerCase(),tagKey=tag.toUpperCase();
  if(await clanOf(c,id))fail(409,'already_in_clan');
  if(await first(c,'SELECT 1 FROM snake_lab.clan_v1 WHERE name_key=$1 OR tag=$2',[nameKey,tagKey]))fail(409,'clan_exists');
  const clan=randomUUID();
  await query(c,'INSERT INTO snake_lab.clan_v1(id,name,name_key,tag,owner_id) VALUES($1,$2,$3,$4,$5)',
   [clan,name,nameKey,tagKey,id]);
  await addMember(c,id,clan,at);await clearInvitations(c,id);
 },
 async invite(c,id,at,data){
  const clan=await clanOf(c,id),username=data.username.trim();
  if(!clan||clan.owner_id!==id)fail(403,'clan_owner_required');
  if(!userName.test(username))fail(400,'invalid_request');
  const target=await accountByName(c,username.toLowerCase());
  if(!target||target.id===id||await memberOf(c,target.id))fail(409,'clan_invite_unavailable');
  if(await first(c,'SELECT 1 FROM snake_lab.clan_invite_v1 WHERE clan_id=$1 AND recipient_id=$2 AND expires_at>$3',
    [clan.id,target.id,at]))return;
  await ensureSpace(c,clan.id);
  const {outgoing,incoming}=await first(c,`
   SELECT (SELECT count(*)::int FROM snake_lab.clan_invite_v1 WHERE clan_id=$1 AND expires_at>$3) AS outgoing,
          (SELECT count(*)::int FROM snake_lab.clan_invite_v1 WHERE recipient_id=$2 AND expires_at>$3) AS incoming
  `,[clan.id,target.id,at]);
  if(outgoing>=CLAN_INVITE_LIMIT||incoming>=CLAN_INVITE_LIMIT)fail(409,'clan_invite_unavailable');
  await query(c,'DELETE FROM snake_lab.clan_invite_v1 WHERE clan_id=$1 AND recipient_id=$2 AND expires_at<=$3',
    [clan.id,target.id,at]);
  await query(c,'INSERT INTO snake_lab.clan_invite_v1(id,clan_id,recipient_id,expires_at) VALUES($1,$2,$3,$4)',
    [randomUUID(),clan.id,target.id,at+CLAN_INVITE_TTL]);
 },
 async accept(c,id,at,data){
  if(!inviteId.test(data.id))fail(400,'invalid_request');
  if(await clanOf(c,id))fail(409,'already_in_clan');
  const invitation=await first(c,'SELECT clan_id FROM snake_lab.clan_invite_v1 WHERE id=$1 AND recipient_id=$2 AND expires_at>$3',
    [data.id,id,at]);
  if(!invitation)fail(409,'clan_invite_expired');
  await ensureSpace(c,invitation.clan_id);
  await addMember(c,id,invitation.clan_id,at);await clearInvitations(c,id);
 },
 async leave(c,id,at,data){
  const clan=await clanOf(c,id);
  if(!clan||clan.tag!==data.tag)fail(409,'clan_membership_changed');
  if(clan.owner_id===id)fail(409,'clan_owner_cannot_leave');
  await query(c,'DELETE FROM snake_lab.clan_member_v1 WHERE account_id=$1 AND clan_id=$2',[id,clan.id]);
 },
 transfer:(c,id,at,data)=>manage(c,id,at,data,true),
 remove:(c,id,at,data)=>manage(c,id,at,data,false),
};

export function makeLocalPostgresClanHttp(tx,options={}){
 const now=options.now??Date.now;
 return async (req,res)=>{
  const path=String(req.url||'').split('?',1)[0],scrimmage=options.clanScrimmageEnabled===true&&clanScrimmageRoute(path,req.method);
  const action=scrimmage||clanRoute(path,req.method);
  if(!action)return false;
  const write=action!=='view';
  try{
   if(!ownsLoopback(req)||!clanOriginAllowed(req,{write}))fail(403,'origin_rejected');
   if(req.url!==path)fail(400,'invalid_request');
   const expected=req.headers['x-snake-account-id'];
   if((write||expected!==undefined)&&!(/^[1-9][0-9]{0,15}$/).test(String(expected??'')))
    fail(409,'clan_account_changed');
   const hash=tokenHash(req),body=write?await readBody(req,(scrimmage?clanScrimmageRequestKeys:clanRequestKeys)[action]):null;
   const {id,value}=await tx(async c=>{
    // A single short clan-only writer lock serializes membership uniqueness,
    // ownership and both invite/roster caps. Never lock wallet or match rows.
    if(!write)await query(c,'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    await query(c,"SET LOCAL statement_timeout='2s'; SET LOCAL lock_timeout='1250ms'");
    if(write)await query(c,'SELECT pg_catalog.pg_advisory_xact_lock($1::int,$2::int)',lock);
    const at=now();
    if(!Number.isSafeInteger(at)||at<0||at>Number.MAX_SAFE_INTEGER-CLAN_INVITE_TTL)throw Error('invalid_clan_clock');
    const session=write?
     await first(c,'SELECT snake_lab.clan_lock_session_v1($1,$2)::text AS id',[hash,at]):
     await first(c,'SELECT account_id::text AS id FROM snake_lab.login_session WHERE digest=$1 AND expires_at>$2',[hash,at]);
    const id=session?.id;if(!id)fail(401,'login_required');
    if((write||expected!==undefined)&&expected!==id)fail(409,'clan_account_changed');
    if(scrimmage){
     const result=write?await mutatePostgresClanScrimmage(c,action,id,at,body,fail):
      await postgresClanScrimmageView(c,id,at);
     return {id,value:result};
    }
    if(write){
     await query(c,`DELETE FROM snake_lab.clan_invite_v1 WHERE id IN (
       SELECT id FROM snake_lab.clan_invite_v1 WHERE expires_at<=$1 ORDER BY expires_at,id LIMIT 128
     )`,[at]);
     await actions[action](c,id,at,body);
    }
    return {id,value:await view(c,id,at)};
   });
   reply(res,action==='create'?201:200,value,id);
  }catch(error){
   if(error instanceof ClanError)reply(res,error.status,{error:error.message});
   else{
    options.onError?.(new Error('postgres_clans_unavailable'));
    reply(res,503,{error:'clan_unavailable'});
   }
  }
  return true;
 };
}
