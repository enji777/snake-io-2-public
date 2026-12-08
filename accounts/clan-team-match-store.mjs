import {randomUUID as ownerId} from "node:crypto";

const maxTime=Number.MAX_SAFE_INTEGER;
const teamsByIndex=Object.freeze([
  Object.freeze({team:'amber',color:'#f6ac63'}),
  Object.freeze({team:'mint',color:'#7df0b6'}),
]);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const account=id=>Number.isSafeInteger(id)&&id>0;
const time=at=>Number.isSafeInteger(at)&&at>=0;
const challengeKey=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const matchKey=value=>typeof value==='string'&&/^clan_[a-f0-9]{64}$/.test(value);
const clanKey=id=>account(id)?String(id):
  (typeof id==='string'&&/^[1-9]\d{0,15}$/.test(id)&&account(Number(id))?id:null);
const exact=(value,keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const invalid=()=>{throw new TypeError('invalid_clan_team_match');};
const corrupt=()=>{throw new Error('clan_team_match_store_corrupt');};

function canonicalTeams(value){
  if(!Array.isArray(value)||value.length!==2)return null;
  const clans=new Set(),ids=new Set(),teams=[];
  for(const entry of value){
    const clanId=clanKey(entry?.clanId);
    if(!clanId||clans.has(clanId)||!Array.isArray(entry.players)||entry.players.length!==2)return null;
    clans.add(clanId);
    const players=[];
    for(const p of entry.players){
      const id=p?.accountId,nick=p?.nick;
      if(!account(id)||ids.has(id)||typeof nick!=='string'||nick!==nick.trim()||
        !nick||[...nick].length>24||/[\p{Cc}\p{Cf}]/u.test(nick))return null;
      ids.add(id);players.push({accountId:id,nick});
    }
    players.sort((a,b)=>a.accountId-b.accountId);teams.push({clanId,players});
  }
  return teams;
}

function canonicalResult(value){
  if(!exact(value,['cause','winner','teams'])||value.cause!=='time'||
    !Array.isArray(value.teams)||value.teams.length!==2)return null;
  const teams=[];
  for(const [index,entry] of value.teams.entries()){
    const expected=teamsByIndex[index];
    if(!exact(entry,['team','color','score'])||entry.team!==expected.team||entry.color!==expected.color||
      !Number.isSafeInteger(entry.score)||entry.score<0)return null;
    teams.push({...expected,score:entry.score||0});
  }
  const winner=teams[0].score===teams[1].score?null:teams[teams[0].score>teams[1].score?0:1].team;
  return winner===value.winner?{cause:'time',winner,teams}:null;
}

/**
 * Optional sibling of the ordinary SQLite ledger, exclusively for local
 * friendly clan games. The caller holds the durable single owner lease
 * before opening a file-backed match store and running recoverAbandoned.
 * readRoster is the authoritative synchronous SQLite roster reader on this
 * connection; it is rechecked under the same BEGIN IMMEDIATE as reservation.
 * No game is publishable on a null start acknowledgement. Terminal records
 * outlive the transient challenge and joining/restarting cannot replay it.
 * Optional cupReceipts consumes the already-written match rows using this
 * connection and the SAME transaction. Its hooks must be synchronous and
 * must throw on a conflict; they perform no work for an unbound challenge.
 * prepareStartTx is an optional pre-write decision in the same transaction:
 * false means deny and roll back even any staged binding or generation work.
 */
export function makeSqliteClanTeamMatchStore(db,{clock=Date.now,writeTransaction,readRoster,
  cupReceipts=null,prepareStartTx=null}={}){
  if([clock,writeTransaction,readRoster].some(fn=>typeof fn!=='function')||
    (prepareStartTx!==null&&typeof prepareStartTx!=='function')||
    (cupReceipts!==null&&(!plain(cupReceipts)||[cupReceipts.attachMatchTx,cupReceipts.settleMatchTx].some(fn=>typeof fn!=='function'))))
    throw TypeError('clan_team_match_store_configuration');
  function synchronous(value){
    if(value!==null&&(typeof value==='object'||typeof value==='function')&&typeof value.then==='function'){
      // An async receipt cannot participate in BEGIN IMMEDIATE. Discard its
      // rejection and fail the whole enclosing write, never publish an ACK.
      void Promise.resolve(value).catch(()=>{});
      throw TypeError('clan_team_cup_hook_must_be_synchronous');
    }
    return value;
  }
  function cupTransition(method,challengeId,matchId){
    if(cupReceipts===null)return;
    synchronous(cupReceipts[method](Object.freeze({challengeId,matchId})));
  }
  const startDenied=Object.freeze(new Error('clan_team_start_denied'));
  // Per open owner token. It is not sent to clients; recovery can terminally
  // abort only rows from an earlier owner, never this owner's active game.
  const owner=ownerId();
  writeTransaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS clan_team_match_v1(
      serial INTEGER PRIMARY KEY,
      challenge_id TEXT NOT NULL UNIQUE,
      match_id TEXT NOT NULL UNIQUE,
      owner_epoch TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('running','finished','aborted')),
      started_at INTEGER NOT NULL CHECK(started_at BETWEEN 0 AND ${maxTime}),
      played_at INTEGER CHECK(played_at BETWEEN started_at AND ${maxTime}),
      result_json TEXT,
      CHECK((state='running' AND played_at IS NULL AND result_json IS NULL) OR
        (state='aborted' AND played_at IS NOT NULL AND result_json IS NULL) OR
        (state='finished' AND played_at IS NOT NULL AND result_json IS NOT NULL))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS clan_team_match_seat_v1(
      match_serial INTEGER NOT NULL REFERENCES clan_team_match_v1(serial) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      clan_id INTEGER NOT NULL CHECK(clan_id>0),
      team TEXT NOT NULL CHECK(team IN ('amber','mint')),
      position INTEGER NOT NULL CHECK(position IN (0,1)),
      PRIMARY KEY(match_serial,team,position),
      UNIQUE(match_serial,account_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_team_match_seat_account_v1
      ON clan_team_match_seat_v1(account_id,match_serial DESC);
    CREATE INDEX IF NOT EXISTS clan_team_match_running_v1 ON clan_team_match_v1(owner_epoch) WHERE state='running';
  `));
  const q=Object.fromEntries(Object.entries({
    exists:'SELECT 1 FROM clan_team_match_v1 WHERE challenge_id=? OR match_id=? LIMIT 1',
    active:`SELECT 1 FROM clan_team_match_seat_v1 s JOIN clan_team_match_v1 m ON m.serial=s.match_serial
      WHERE s.account_id=? AND m.state='running' LIMIT 1`,
    add:`INSERT INTO clan_team_match_v1(challenge_id,match_id,owner_epoch,state,started_at) VALUES(?,?,?,'running',?)`,
    seat:`INSERT INTO clan_team_match_seat_v1(match_serial,account_id,clan_id,team,position) VALUES(?,?,?,?,?)`,
    byMatch:'SELECT * FROM clan_team_match_v1 WHERE match_id=?',
    finish:`UPDATE clan_team_match_v1 SET state='finished',result_json=?,played_at=?
      WHERE serial=? AND state='running' AND owner_epoch=?`,
    abort:`UPDATE clan_team_match_v1 SET state='aborted',played_at=?
      WHERE serial=? AND state='running' AND owner_epoch=?`,
    recover:`UPDATE clan_team_match_v1 SET state='aborted',played_at=max(started_at,?)
      WHERE state='running' AND owner_epoch<>?`,
    own:`SELECT m.*,s.team FROM clan_team_match_seat_v1 s JOIN clan_team_match_v1 m ON m.serial=s.match_serial
      WHERE s.account_id=? ORDER BY s.match_serial DESC LIMIT 1`,
  }).map(([name,sql])=>[name,db.prepare(sql)]));
  const abandonedForCup=cupReceipts===null?null:db.prepare(
    "SELECT challenge_id,match_id FROM clan_team_match_v1 WHERE state='running' AND owner_epoch<>? ORDER BY serial");
  // The account adapter installs the optional binding schema after this
  // store and before recovery. Resolve the projection lazily; independent
  // friendly implementations of cupReceipts may have no such table.
  let projectedCupGame;
  const hasCupBinding=cupReceipts===null?null:db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE name='clan_cup_binding_v1' AND type='table'");
  function ownCupGame(row){
    if(!projectedCupGame&&hasCupBinding?.get()){
      const versioned=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='clan_cup_attempt_schema_v2' AND type='table'").get();
      projectedCupGame=db.prepare(versioned?
        'SELECT game FROM clan_cup_attempt_v2 WHERE match_serial=? AND challenge_id=?':
        'SELECT game FROM clan_cup_binding_v1 WHERE match_serial=? AND challenge_id=?');
    }
    const game=projectedCupGame?.get(row.serial,row.challenge_id)?.game;
    if(game===undefined)return undefined;
    if(!Number.isSafeInteger(game)||game<1||game>3)corrupt();
    return game;
  }
  const at=()=>{const n=clock();if(!time(n))throw RangeError('invalid_clan_team_match_clock');return n;};
  function resultOf(row){
    let result;
    try{result=canonicalResult(JSON.parse(row.result_json));}catch{corrupt();}
    if(!result)corrupt();
    return result;
  }
  function dto(row,own=false){
    const record={state:row.state,challengeId:row.challenge_id,matchId:row.match_id};
    if(own){
      record.team=row.team;
      const game=ownCupGame(row);
      if(game!==undefined)record.cupGame=game;
    }
    if(row.state==='running'){if(own)record.startedAt=row.started_at;return record;}
    record.playedAt=row.played_at;
    if(row.state==='finished'){
      record.result=resultOf(row);
      if(own)record.result.outcome=record.result.winner===null?'draw':record.result.winner===row.team?'win':'loss';
    }
    return record;
  }
  function start(data){
    const cup=plain(data)&&Object.hasOwn(data,'cupGame');
    if(!exact(data,cup?['challengeId','matchId','teams','cupGame']:['challengeId','matchId','teams'])||
      !challengeKey(data.challengeId)||!matchKey(data.matchId)||
      (cup&&(!prepareStartTx||!Number.isSafeInteger(data.cupGame)||data.cupGame<1||data.cupGame>3)))
      return invalid();
    const {challengeId,matchId}=data,teams=canonicalTeams(data.teams);
    if(!teams)return invalid();
    const cupGame=cup?data.cupGame:null;
    try{
      return writeTransaction(()=>{
        if(q.exists.get(challengeId,matchId))return null;
        let startedAt=at();
        const approved=readRoster(teams[0].players[0].accountId);
        if(!approved||approved.challengeId!==challengeId||!time(approved.expiresAt)||approved.expiresAt<=startedAt||
          JSON.stringify(canonicalTeams(approved.teams))!==JSON.stringify(teams))return null;
        if(teams.some(group=>group.players.some(player=>q.active.get(player.accountId))))return null;
        if(prepareStartTx){
          for(const row of teams){
            row.players.forEach(Object.freeze);
            Object.freeze(row.players);
            Object.freeze(row);
          }
          const decision=synchronous(prepareStartTx(Object.freeze({challengeId,teams:Object.freeze(teams),cupGame})));
          if(decision===false)throw startDenied;
          if(decision!==true)throw TypeError('invalid_clan_team_start_decision');
          // Binding timestamps in the same transaction can be a tick newer
          // than the initial roster read; persist start only after prepare.
          startedAt=Math.max(startedAt,at());
          if(approved.expiresAt<=startedAt)throw startDenied;
        }
        const serial=q.add.run(challengeId,matchId,owner,startedAt).lastInsertRowid;
        for(const [i,group] of teams.entries())for(const [position,player] of group.players.entries()){
          q.seat.run(serial,player.accountId,Number(group.clanId),teamsByIndex[i].team,position);
        }
        cupTransition('attachMatchTx',challengeId,matchId);
        return {state:'running',challengeId,matchId};
      });
    }catch(error){if(error===startDenied)return null;throw error;}
  }
  function finish(data){
    if(!exact(data,['matchId','result'])||!matchKey(data.matchId))return invalid();
    const result=canonicalResult(data.result);
    if(!result)return invalid();
    const encoded=JSON.stringify(result);
    return writeTransaction(()=>{
      const row=q.byMatch.get(data.matchId);
      if(!row)return null;
      // Exact replay is read-only. The attached cup receipt, if any, was
      // already committed atomically with the original final.
      if(row.state==='finished')return JSON.stringify(resultOf(row))===encoded?dto(row):null;
      if(row.state!=='running'||row.owner_epoch!==owner)return null;
      const playedAt=Math.max(at(),row.started_at);
      if(q.finish.run(encoded,playedAt,row.serial,owner).changes!==1)corrupt();
      cupTransition('settleMatchTx',row.challenge_id,row.match_id);
      return dto(q.byMatch.get(data.matchId));
    });
  }
  function abort(data){
    if(!exact(data,['matchId'])||!matchKey(data.matchId))return invalid();
    return writeTransaction(()=>{
      const row=q.byMatch.get(data.matchId);
      if(!row)return null;
      if(row.state==='aborted')return dto(row);
      if(row.state!=='running'||row.owner_epoch!==owner)return null;
      const playedAt=Math.max(at(),row.started_at);
      if(q.abort.run(playedAt,row.serial,owner).changes!==1)corrupt();
      cupTransition('settleMatchTx',row.challenge_id,row.match_id);
      return dto(q.byMatch.get(data.matchId));
    });
  }
  function recoverAbandoned(){
    return writeTransaction(()=>{
      const recoveredAt=at();
      if(abandonedForCup===null)return q.recover.run(recoveredAt,owner).changes;
      const abandoned=abandonedForCup.all(owner);
      const n=q.recover.run(recoveredAt,owner).changes;
      if(n!==abandoned.length)corrupt();
      for(const row of abandoned)cupTransition('settleMatchTx',row.challenge_id,row.match_id);
      return n;
    });
  }
  return Object.freeze({start,finish,abort,recoverAbandoned,
    readOwn(accountId){
      if(!account(accountId))return invalid();
      const row=q.own.get(accountId);
      return row?dto(row,true):null;
    },
  });
}
