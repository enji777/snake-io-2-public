import {randomUUID} from 'node:crypto';

export const CLAN_SCRIMMAGE_TTL_MS=86_400_000;
const prefix='/api/account/clan/challenges';
const username=/^[A-Za-z0-9_]{3,24}$/;
const tag=/^[A-Za-z0-9]{2,6}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ownRosterLimit=20;
const account=id=>Number.isSafeInteger(id)&&id>0;

export const clanScrimmageRequestKeys=Object.freeze({
  create:Object.freeze(['opponentTag','first','second']),
  accept:Object.freeze(['id','first','second']),
  cancel:Object.freeze(['id']),
});
export function clanScrimmageRoute(path,method){
  if(method==='GET'&&path===prefix)return 'view';
  if(method!=='POST')return null;
  switch(path){
    case prefix:return 'create';
    case prefix+'/accept':return 'accept';
    case prefix+'/cancel':return 'cancel';
    default:return null;
  }
}

/**
 * Optional private 2x2 roster reservation. The account adapter supplies a
 * signed account identity, the existing SQLite connection, and its BEGIN
 * IMMEDIATE transaction. A ready challenge is not a game, queue, reward,
 * rating change, or a permission to start without future revalidation.
 */
export function makeSqliteClanScrimmage(db,{now,fail,writeTransaction}){
  writeTransaction(()=>{
    const stampSchemaIntact=db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE
      (type='table' AND name='clan_scrimmage_member_stamp_v1') OR
      (type='trigger' AND name IN ('clan_scrimmage_member_stamp_insert_v1',
        'clan_scrimmage_member_stamp_delete_v1','clan_scrimmage_member_stamp_update_v1'))`).get().n===4;
    db.exec(`
    CREATE TABLE IF NOT EXISTS clan_scrimmage_v1(
      id TEXT PRIMARY KEY,
      proposer_clan INTEGER NOT NULL REFERENCES clans_v1(id) ON DELETE CASCADE,
      challenged_clan INTEGER NOT NULL REFERENCES clans_v1(id) ON DELETE CASCADE,
      proposer_leader INTEGER NOT NULL CHECK(proposer_leader>0),
      challenged_leader INTEGER NOT NULL CHECK(challenged_leader>0),
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready')),
      created_at INTEGER NOT NULL CHECK(created_at>=0),
      expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
      accepted_at INTEGER,
      CHECK(proposer_clan<>challenged_clan AND proposer_leader<>challenged_leader),
      CHECK((state='pending' AND accepted_at IS NULL) OR
        (state='ready' AND accepted_at IS NOT NULL AND accepted_at>=created_at AND accepted_at<expires_at))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_scrimmage_expiry_v1 ON clan_scrimmage_v1(expires_at,id);
    CREATE TABLE IF NOT EXISTS clan_scrimmage_hold_v1(
      clan_id INTEGER PRIMARY KEY REFERENCES clans_v1(id) ON DELETE CASCADE,
      challenge_id TEXT NOT NULL REFERENCES clan_scrimmage_v1(id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_scrimmage_hold_id_v1 ON clan_scrimmage_hold_v1(challenge_id);
    CREATE TABLE IF NOT EXISTS clan_scrimmage_slot_v1(
      challenge_id TEXT NOT NULL REFERENCES clan_scrimmage_v1(id) ON DELETE CASCADE,
      side TEXT NOT NULL CHECK(side IN ('proposer','challenged')),
      position INTEGER NOT NULL CHECK(position IN (0,1)),
      account_id INTEGER NOT NULL CHECK(account_id>0),
      account_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','member')),
      joined_at INTEGER NOT NULL,
      membership_stamp INTEGER CHECK(membership_stamp BETWEEN 1 AND 9007199254740991),
      PRIMARY KEY(challenge_id,side,position),
      UNIQUE(challenge_id,account_id)
    ) STRICT;
    -- One row per current membership. AUTOINCREMENT never reuses a
    -- committed incarnation even if a member leaves/rejoins in one ms.
    CREATE TABLE IF NOT EXISTS clan_scrimmage_member_stamp_v1(
      stamp INTEGER PRIMARY KEY AUTOINCREMENT CHECK(stamp BETWEEN 1 AND 9007199254740991),
      account_id INTEGER NOT NULL UNIQUE REFERENCES clan_members_v1(account_id) ON DELETE CASCADE,
      clan_id INTEGER NOT NULL
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS clan_scrimmage_member_stamp_insert_v1
      AFTER INSERT ON clan_members_v1
      BEGIN
        DELETE FROM clan_scrimmage_member_stamp_v1 WHERE account_id=NEW.account_id;
        INSERT INTO clan_scrimmage_member_stamp_v1(account_id,clan_id) VALUES(NEW.account_id,NEW.clan_id);
      END;
    CREATE TRIGGER IF NOT EXISTS clan_scrimmage_member_stamp_delete_v1
      AFTER DELETE ON clan_members_v1
      BEGIN
        DELETE FROM clan_scrimmage_member_stamp_v1 WHERE account_id=OLD.account_id;
      END;
    CREATE TRIGGER IF NOT EXISTS clan_scrimmage_member_stamp_update_v1
      AFTER UPDATE OF account_id,clan_id,joined_at ON clan_members_v1
      WHEN OLD.account_id<>NEW.account_id OR OLD.clan_id<>NEW.clan_id OR OLD.joined_at<>NEW.joined_at
      BEGIN
        DELETE FROM clan_scrimmage_member_stamp_v1 WHERE account_id IN (OLD.account_id,NEW.account_id);
        INSERT INTO clan_scrimmage_member_stamp_v1(account_id,clan_id) VALUES(NEW.account_id,NEW.clan_id);
      END;
    `);
    if(!db.prepare('PRAGMA table_info(clan_scrimmage_slot_v1)').all().some(col=>col.name==='membership_stamp'))
      db.exec(`ALTER TABLE clan_scrimmage_slot_v1 ADD COLUMN membership_stamp INTEGER
        CHECK(membership_stamp BETWEEN 1 AND 9007199254740991)`);
    if(!stampSchemaIntact)db.exec(`
      -- Legacy pending evidence and any partly repaired stamp schema
      -- cannot prove continuity. Existing ready rosters remain frozen.
      UPDATE clan_scrimmage_slot_v1 SET membership_stamp=NULL WHERE challenge_id IN (
        SELECT id FROM clan_scrimmage_v1 WHERE state='pending'
      );
      DELETE FROM clan_scrimmage_member_stamp_v1;
    `);
    db.exec(`
      INSERT INTO clan_scrimmage_member_stamp_v1(account_id,clan_id)
      SELECT m.account_id,m.clan_id FROM clan_members_v1 m WHERE NOT EXISTS (
        SELECT 1 FROM clan_scrimmage_member_stamp_v1 s WHERE s.account_id=m.account_id
      ) ORDER BY m.account_id;
    `);
  });

  const st=Object.fromEntries(Object.entries({
    clan:`SELECT c.id,c.name,c.tag,c.owner_id FROM clan_members_v1 m
      JOIN clans_v1 c ON c.id=m.clan_id WHERE m.account_id=?`,
    byClanId:'SELECT id,name,tag,owner_id FROM clans_v1 WHERE id=?',
    byTag:'SELECT id,name,tag,owner_id FROM clans_v1 WHERE tag=?',
    roster:`SELECT a.name FROM clan_members_v1 m JOIN accounts a ON a.id=m.account_id
      WHERE m.clan_id=? ORDER BY m.account_id!=?,m.joined_at,m.account_id LIMIT ${ownRosterLimit}`,
    byMemberName:`SELECT m.account_id,a.name,m.joined_at,s.stamp AS membership_stamp FROM clan_members_v1 m
      JOIN accounts a ON a.id=m.account_id
      JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=m.account_id AND s.clan_id=m.clan_id
      WHERE m.clan_id=? AND a.name_key=?`,
    byMemberId:`SELECT m.account_id,a.name,m.joined_at,s.stamp AS membership_stamp FROM clan_members_v1 m
      JOIN accounts a ON a.id=m.account_id
      JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=m.account_id AND s.clan_id=m.clan_id
      WHERE m.clan_id=? AND m.account_id=?`,
    scoped:`SELECT ch.*,a.tag AS proposer_tag,b.tag AS challenged_tag
      FROM clan_scrimmage_hold_v1 h JOIN clan_scrimmage_v1 ch ON ch.id=h.challenge_id
      JOIN clans_v1 a ON a.id=ch.proposer_clan JOIN clans_v1 b ON b.id=ch.challenged_clan
      WHERE h.clan_id=? AND ch.expires_at>? AND h.clan_id IN (ch.proposer_clan,ch.challenged_clan)`,
    slots:`SELECT account_id,account_name,role,joined_at,membership_stamp FROM clan_scrimmage_slot_v1
      WHERE challenge_id=? AND side=? ORDER BY position`,
    sweep:`DELETE FROM clan_scrimmage_v1 WHERE id IN (
      SELECT id FROM clan_scrimmage_v1 WHERE expires_at<=? ORDER BY expires_at,id LIMIT 128)`,
    sweepPair:`DELETE FROM clan_scrimmage_v1 WHERE expires_at<=? AND id IN (
      SELECT challenge_id FROM clan_scrimmage_hold_v1 WHERE clan_id IN (?,?))`,
    occupied:'SELECT 1 FROM clan_scrimmage_hold_v1 WHERE clan_id IN (?,?) LIMIT 1',
    create:`INSERT INTO clan_scrimmage_v1(id,proposer_clan,challenged_clan,proposer_leader,challenged_leader,
      created_at,expires_at) VALUES(?,?,?,?,?,?,?)`,
    hold:'INSERT INTO clan_scrimmage_hold_v1(clan_id,challenge_id) VALUES(?,?)',
    ownsHold:'SELECT 1 FROM clan_scrimmage_hold_v1 WHERE clan_id=? AND challenge_id=?',
    slot:`INSERT INTO clan_scrimmage_slot_v1(
      challenge_id,side,position,account_id,account_name,role,joined_at,membership_stamp)
      VALUES(?,?,?,?,?,?,?,?)`,
    accept:"UPDATE clan_scrimmage_v1 SET state='ready',accepted_at=? WHERE id=? AND state='pending'",
    remove:'DELETE FROM clan_scrimmage_v1 WHERE id=?',
  }).map(([name,sql])=>[name,db.prepare(sql)]));

  const invalid=()=>fail(400,'invalid_request');
  const unavailable=()=>fail(409,'clan_challenge_unavailable');
  function clock(){
    const at=now();
    if(!Number.isSafeInteger(at)||at<0||at>Number.MAX_SAFE_INTEGER-CLAN_SCRIMMAGE_TTL_MS)
      throw RangeError('invalid_clan_scrimmage_clock');
    return at;
  }
  function who(identify){
    const id=identify();
    if(!account(id))return fail(401,'login_required');
    return id;
  }
  const role=(clan,id)=>clan.owner_id===id?'owner':'member';
  function view(id,at){
    const clan=st.clan.get(id);
    if(!clan)return {clan:null,roster:[],challenge:null};
    const roster=st.roster.all(clan.id,clan.owner_id).map(({name})=>({name}));
    const row=st.scoped.get(clan.id,at);
    let challenge=null;
    if(row){
      const outgoing=row.proposer_clan===clan.id;
      const names=side=>st.slots.all(row.id,side).map(s=>s.account_name);
      const proposer=names('proposer'),challenged=names('challenged');
      if(proposer.length!==2||challenged.length!==(row.state==='ready'?2:0))
        throw Error('clan_scrimmage_roster_corrupt');
      challenge={id:row.id,state:row.state,outgoing,
        opponentTag:outgoing?row.challenged_tag:row.proposer_tag,
        ownRoster:outgoing?proposer:challenged,opponentRoster:outgoing?challenged:proposer,
        expiresAt:row.expires_at};
    }
    return {clan:{name:clan.name,tag:clan.tag,role:role(clan,id)},roster,challenge};
  }
  function owned(id){
    const clan=st.clan.get(id);
    if(!clan||clan.owner_id!==id)return fail(403,'clan_owner_required');
    return clan;
  }
  function names(data){
    const pair=[data.first,data.second].map(value=>{
      if(typeof value!=='string'||!username.test(value.trim()))return invalid();
      return value.trim().toLowerCase();
    });
    if(pair[0]===pair[1])return invalid();
    return pair;
  }
  function reference(value){
    if(typeof value!=='string'||!uuid.test(value))return invalid();
    return value;
  }
  function resolveNames(clan,pair){
    const players=pair.map(name=>st.byMemberName.get(clan.id,name));
    if(players.some(p=>!p||!account(p.membership_stamp))||players[0].account_id===players[1].account_id)return unavailable();
    return players;
  }
  function recordSlots(id,side,clan,players){
    for(const [position,p] of players.entries())
      st.slot.run(id,side,position,p.account_id,p.name,role(clan,p.account_id),p.joined_at,p.membership_stamp);
  }
  function ownChallenge(clan,id,at){
    const row=st.scoped.get(clan.id,at);
    if(row?.id!==id)return unavailable();
    return row;
  }

  const ops={
    create(id,at,data){
      const clan=owned(id),pair=names(data);
      if(typeof data.opponentTag!=='string'||!tag.test(data.opponentTag.trim()))return invalid();
      const opposite=st.byTag.get(data.opponentTag.trim().toUpperCase());
      if(!opposite||opposite.id===clan.id||!st.byMemberId.get(opposite.id,opposite.owner_id))return unavailable();
      st.sweepPair.run(at,clan.id,opposite.id);
      if(st.occupied.get(clan.id,opposite.id))return unavailable();
      const chosen=resolveNames(clan,pair),key=randomUUID();
      st.create.run(key,clan.id,opposite.id,id,opposite.owner_id,at,at+CLAN_SCRIMMAGE_TTL_MS);
      st.hold.run(clan.id,key);
      st.hold.run(opposite.id,key);
      recordSlots(key,'proposer',clan,chosen);
    },
    accept(id,at,data){
      const clan=owned(id),key=reference(data.id),pair=names(data);
      const row=ownChallenge(clan,key,at);
      if(row.challenged_clan!==clan.id||row.challenged_leader!==id)return unavailable();
      const source=st.byClanId.get(row.proposer_clan);
      if(!source||source.owner_id!==row.proposer_leader||!st.byMemberId.get(source.id,source.owner_id)||
         !st.ownsHold.get(source.id,key))return unavailable();
      if(row.state==='ready'){
        const accepted=st.slots.all(key,'challenged');
        if(accepted.length!==2||accepted.some((p,i)=>p.account_name.toLowerCase()!==pair[i]))return unavailable();
        return;
      }
      const proposed=st.slots.all(key,'proposer');
      if(proposed.length!==2||proposed.some(p=>{
        const current=st.byMemberId.get(source.id,p.account_id);
        return !current||!account(p.membership_stamp)||current.membership_stamp!==p.membership_stamp||
          current.name!==p.account_name||current.joined_at!==p.joined_at||role(source,p.account_id)!==p.role;
      }))return unavailable();
      const chosen=resolveNames(clan,pair);
      recordSlots(key,'challenged',clan,chosen);
      if(st.accept.run(at,key).changes!==1)return unavailable();
    },
    cancel(id,at,data){
      const clan=owned(id),key=reference(data.id);
      ownChallenge(clan,key,at);
      // A new leader can clear a stale reservation; accepting still checks
      // both original leader snapshots. Cancellation never touches a duel.
      if(st.remove.run(key).changes!==1)return unavailable();
    },
  };
  return Object.freeze({
    read(identify){
      db.exec('BEGIN');
      try{const value=view(who(identify),clock());db.exec('COMMIT');return value;}
      catch(error){db.exec('ROLLBACK');throw error;}
    },
    mutate(action,identify,data){
      if(!Object.hasOwn(ops,action))return invalid();
      return writeTransaction(()=>{
        const id=who(identify),at=clock();
        st.sweep.run(at);
        ops[action](id,at,data);
        return view(id,at);
      });
    },
  });
}
