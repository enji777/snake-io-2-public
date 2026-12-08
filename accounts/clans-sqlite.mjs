import {randomUUID} from 'node:crypto';

export const CLAN_MEMBER_LIMIT=20;
export const CLAN_INVITE_LIMIT=12;
export const CLAN_INVITE_TTL=48*60*60*1000;

const inviteId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const username=/^[A-Za-z0-9_]{3,24}$/;
const namePattern=/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*[\p{L}\p{M}\p{N}]$/u;
const tagPattern=/^[A-Za-z0-9]{2,6}$/;
const canonicalTag=/^[A-Z0-9]{2,6}$/;

export const clanRequestKeys=Object.freeze({
  create:Object.freeze(['name','tag']),invite:Object.freeze(['username']),
  accept:Object.freeze(['id']),leave:Object.freeze(['tag']),
  transfer:Object.freeze(['tag','username']),remove:Object.freeze(['tag','username']),
});

export function clanRoute(path,method){
  switch(method+' '+path){
    case 'GET /api/account/clan':return 'view';
    case 'POST /api/account/clan':return 'create';
    case 'POST /api/account/clan/invite':return 'invite';
    case 'POST /api/account/clan/accept':return 'accept';
    case 'POST /api/account/clan/leave':return 'leave';
    case 'POST /api/account/clan/transfer':return 'transfer';
    case 'POST /api/account/clan/remove':return 'remove';
    default:return null;
  }
}

export function clanOriginAllowed(req,{publicOrigin,secureCookies,write}){
  const origin=req.headers.origin;
  const site=req.headers['sec-fetch-site'];
  const expected=publicOrigin||`${secureCookies?'https':'http'}://${req.headers.host}`;
  if(!req.headers.host||site==='cross-site'||site==='same-site')return false;
  return write?origin===expected:origin===undefined||origin===expected;
}

// Only the account adapter that owns the existing SQLite connection calls
// this store; all route writes use its BEGIN IMMEDIATE transaction.
export function makeSqliteClans(db,{now,fail,writeTransaction}){
  writeTransaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS clans_v1(
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 3 AND 32),
      name_key TEXT NOT NULL UNIQUE,
      tag TEXT NOT NULL UNIQUE CHECK(length(tag) BETWEEN 2 AND 6),
      owner_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS clan_members_v1(
      account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      clan_id INTEGER NOT NULL REFERENCES clans_v1(id) ON DELETE CASCADE,
      joined_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_members_clan_v1 ON clan_members_v1(clan_id,joined_at,account_id);
    CREATE TABLE IF NOT EXISTS clan_invites_v1(
      id TEXT PRIMARY KEY,
      clan_id INTEGER NOT NULL REFERENCES clans_v1(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      UNIQUE(clan_id,recipient_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_invites_recipient_v1 ON clan_invites_v1(recipient_id,expires_at,id);
    CREATE INDEX IF NOT EXISTS clan_invites_expiry_v1 ON clan_invites_v1(expires_at,id);
  `));

  const st=Object.fromEntries(Object.entries({
    clan:`SELECT c.id,c.name,c.tag,c.owner_id FROM clan_members_v1 m
      JOIN clans_v1 c ON c.id=m.clan_id WHERE m.account_id=?`,
    roster:`SELECT a.name,m.account_id FROM clan_members_v1 m JOIN accounts a ON a.id=m.account_id
      WHERE m.clan_id=? ORDER BY m.account_id!=?,m.joined_at,m.account_id LIMIT ${CLAN_MEMBER_LIMIT}`,
    incoming:`SELECT i.id,c.name,c.tag FROM clan_invites_v1 i JOIN clans_v1 c ON c.id=i.clan_id
      WHERE i.recipient_id=? AND i.expires_at>? ORDER BY i.expires_at DESC,i.id LIMIT ${CLAN_INVITE_LIMIT}`,
    existingClan:'SELECT 1 FROM clans_v1 WHERE name_key=? OR tag=?',
    addClan:'INSERT INTO clans_v1(name,name_key,tag,owner_id) VALUES(?,?,?,?)',
    addMember:'INSERT INTO clan_members_v1(account_id,clan_id,joined_at) VALUES(?,?,?)',
    dropMember:'DELETE FROM clan_members_v1 WHERE account_id=? AND clan_id=?',
    rosterTarget:`SELECT m.account_id FROM clan_members_v1 m JOIN accounts a ON a.id=m.account_id
      WHERE m.clan_id=? AND a.name_key=?`,
    transferOwner:'UPDATE clans_v1 SET owner_id=? WHERE id=? AND owner_id=?',
    memberCount:'SELECT count(*) AS n FROM clan_members_v1 WHERE clan_id=?',
    account:'SELECT id FROM accounts WHERE name_key=?',
    invite:'SELECT id,clan_id FROM clan_invites_v1 WHERE id=? AND recipient_id=? AND expires_at>?',
    activeInvite:'SELECT 1 FROM clan_invites_v1 WHERE clan_id=? AND recipient_id=? AND expires_at>?',
    outgoingCount:'SELECT count(*) AS n FROM clan_invites_v1 WHERE clan_id=? AND expires_at>?',
    incomingCount:'SELECT count(*) AS n FROM clan_invites_v1 WHERE recipient_id=? AND expires_at>?',
    addInvite:'INSERT INTO clan_invites_v1(id,clan_id,recipient_id,expires_at) VALUES(?,?,?,?)',
    replaceExpiredInvite:'DELETE FROM clan_invites_v1 WHERE clan_id=? AND recipient_id=? AND expires_at<=?',
    clearRecipient:'DELETE FROM clan_invites_v1 WHERE recipient_id=?',
    sweep:`DELETE FROM clan_invites_v1 WHERE id IN (
      SELECT id FROM clan_invites_v1 WHERE expires_at<=? ORDER BY expires_at,id LIMIT 128)`,
  }).map(([key,sql])=>[key,db.prepare(sql)]));

  function view(id,at){
    const c=st.clan.get(id);
    return {
      clan:c?{name:c.name,tag:c.tag,role:c.owner_id===id?'owner':'member',
        members:st.roster.all(c.id,c.owner_id).map(a=>({name:a.name,
          role:a.account_id===c.owner_id?'owner':'member'}))}:null,
      invites:c?[]:st.incoming.all(id,at).map(({id,name,tag})=>({id,name,tag})),
    };
  }
  function ensureSpace(clanId){
    if(st.memberCount.get(clanId).n>=CLAN_MEMBER_LIMIT)fail(409,'clan_full');
  }
  function currentRosterTarget(id,{tag,username:name}){
    const clan=st.clan.get(id);
    if(!clan||clan.owner_id!==id)fail(403,'clan_owner_required');
    if(!canonicalTag.test(tag)||!username.test(name))fail(400,'invalid_request');
    if(clan.tag!==tag)fail(409,'clan_membership_changed');
    const target=st.rosterTarget.get(clan.id,name.toLowerCase())?.account_id;
    if(target===id)fail(400,'invalid_request');
    if(target===undefined)fail(409,'clan_membership_changed');
    return {clan,target};
  }
  const ops={
    create(id,at,data){
      const name=data.name.normalize('NFC').trim().replace(/ +/g,' ');
      const tag=data.tag.trim();
      if(Array.from(name).length<3||Array.from(name).length>32||!namePattern.test(name))fail(400,'invalid_clan_name');
      if(!tagPattern.test(tag))fail(400,'invalid_clan_tag');
      const nameKey=name.toLowerCase(),tagKey=tag.toUpperCase();
      if(st.clan.get(id))fail(409,'already_in_clan');
      if(st.existingClan.get(nameKey,tagKey))fail(409,'clan_exists');
      const clanId=Number(st.addClan.run(name,nameKey,tagKey,id).lastInsertRowid);
      st.addMember.run(id,clanId,at);
      st.clearRecipient.run(id);
    },
    invite(id,at,data){
      const clan=st.clan.get(id);
      if(!clan||clan.owner_id!==id)fail(403,'clan_owner_required');
      const name=data.username.trim();
      if(!username.test(name))fail(400,'invalid_request');
      const recipient=st.account.get(name.toLowerCase())?.id;
      if(!recipient||recipient===id||st.clan.get(recipient))fail(409,'clan_invite_unavailable');
      if(st.activeInvite.get(clan.id,recipient,at))return; // retry does not extend expiry
      ensureSpace(clan.id);
      if(st.outgoingCount.get(clan.id,at).n>=CLAN_INVITE_LIMIT||
        st.incomingCount.get(recipient,at).n>=CLAN_INVITE_LIMIT)fail(409,'clan_invite_unavailable');
      st.replaceExpiredInvite.run(clan.id,recipient,at);
      st.addInvite.run(randomUUID(),clan.id,recipient,at+CLAN_INVITE_TTL);
    },
    accept(id,at,data){
      if(!inviteId.test(data.id))fail(400,'invalid_request');
      if(st.clan.get(id))fail(409,'already_in_clan');
      const invite=st.invite.get(data.id,id,at);
      if(!invite)fail(409,'clan_invite_expired');
      ensureSpace(invite.clan_id);
      st.addMember.run(id,invite.clan_id,at);
      st.clearRecipient.run(id);
    },
    leave(id,at,data){
      const clan=st.clan.get(id);
      if(!clan||clan.tag!==data.tag)fail(409,'clan_membership_changed');
      if(clan.owner_id===id)fail(409,'clan_owner_cannot_leave');
      st.dropMember.run(id,clan.id);
    },
    transfer(id,at,data){
      const {clan,target}=currentRosterTarget(id,data);
      if(st.transferOwner.run(target,clan.id,id).changes!==1)fail(409,'clan_membership_changed');
    },
    remove(id,at,data){
      const {clan,target}=currentRosterTarget(id,data);
      if(st.dropMember.run(target,clan.id).changes!==1)fail(409,'clan_membership_changed');
    },
  };
  return {
    read(identify){
      db.exec('BEGIN');
      try{const output=view(identify(),now());db.exec('COMMIT');return output;}
      catch(error){db.exec('ROLLBACK');throw error;}
    },
    mutate(action,identify,data){
      return writeTransaction(()=>{
        const id=identify(),at=now();
        st.sweep.run(at);
        ops[action](id,at,data);
        return view(id,at);
      });
    },
  };
}
