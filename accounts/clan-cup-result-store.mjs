import {migrateSqliteClanCupAttemptSchema} from './clan-cup-attempt-schema.mjs';
import {makeSqliteClanCupReplayGate} from './clan-cup-replay-gate.mjs';

const contest=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const matchToken=/^clan_[a-f0-9]{64}$/;
const teamColors=Object.freeze({amber:'#f6ac63',mint:'#7df0b6'});
const validInt=value=>Number.isSafeInteger(value)&&value>=0;
const testToken=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const gameSlot=n=>Number.isSafeInteger(n)&&n>=1&&n<=3;
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const conflict=()=>{throw Error('clan_cup_receipt_conflict');};
const invalid=()=>{throw TypeError('invalid_clan_cup_receipt');};
const nick=name=>[...name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim()].slice(0,18).join('');
function participants(entry){
  return [[entry.captain_id,entry.captain_name,entry.captain_stamp,'owner'],
    [entry.teammate_id,entry.teammate_name,entry.teammate_stamp,'member']].sort((a,b)=>a[0]-b[0]);
}
function resultOf(match){
  if(match.state==='aborted'&&match.result_json===null)return {cause:'aborted',winner:null};
  if(match.state!=='finished'||typeof match.result_json!=='string')return conflict();
  let r;
  try{r=JSON.parse(match.result_json);}catch{return conflict();}
  if(!exact(r,['cause','winner','teams'])||r.cause!=='time'||!Array.isArray(r.teams)||r.teams.length!==2)
    return conflict();
  const teams=Object.keys(teamColors);
  if(!r.teams.every((side,i)=>exact(side,['team','color','score'])&&side.team===teams[i]&&
    side.color===teamColors[side.team]&&validInt(side.score)))return conflict();
  const [a,b]=r.teams.map(team=>team.score);
  const winner=a===b?null:a>b?'amber':'mint';
  if(r.winner!==winner)return conflict();
  return {cause:winner===null?'draw':'time',winner};
}

/**
 * Optional SQLite cup tally for the one seeded cup. No public endpoints.
 * Call bind/attach/settle within the caller's BEGIN IMMEDIATE transaction
 * on this exact connection. Unbound ordinary team challenges are a no-op;
 * bound mismatches throw to roll back the enclosing match transaction.
 * Draw/abort tombstones deliberately block the slot rather than advancing
 * or replaying. Rollout/rematch/audit UX is a different block.
 */
export function makeSqliteClanCupResultStore(db,{clock=Date.now,writeTransaction,versionedAttempts=false}={}){
  if(typeof clock!=='function'||typeof writeTransaction!=='function')
    throw TypeError('clan_cup_result_store_configuration');
  // Require both feature prerequisites, even if a lower-level caller has
  // accidentally opened SQLite with foreign key enforcement disabled.
  db.prepare('SELECT 1 FROM clan_cup_bracket_v1 JOIN clan_team_match_v1 LIMIT 0');
  writeTransaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS clan_cup_binding_v1(
      game INTEGER PRIMARY KEY REFERENCES clan_cup_bracket_v1(game),
      challenge_id TEXT NOT NULL UNIQUE,
      amber_entry INTEGER NOT NULL REFERENCES clan_cup_entry_v1(entry_order),
      mint_entry INTEGER NOT NULL REFERENCES clan_cup_entry_v1(entry_order),
      match_serial INTEGER UNIQUE REFERENCES clan_team_match_v1(serial),
      bound_at INTEGER NOT NULL CHECK(bound_at BETWEEN 0 AND 9007199254740991),
      CHECK(amber_entry<>mint_entry)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS clan_cup_advancement_v1(
      game INTEGER PRIMARY KEY REFERENCES clan_cup_binding_v1(game),
      match_serial INTEGER NOT NULL UNIQUE REFERENCES clan_team_match_v1(serial),
      winner_entry INTEGER REFERENCES clan_cup_entry_v1(entry_order),
      cause TEXT NOT NULL CHECK(cause IN ('time','draw','aborted')),
      settled_at INTEGER NOT NULL CHECK(settled_at BETWEEN 0 AND 9007199254740991),
      CHECK((cause='time' AND winner_entry IS NOT NULL) OR (cause<>'time' AND winner_entry IS NULL))
    ) STRICT;
  `));
  const hasVersioned=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='clan_cup_attempt_schema_v2' AND type='table'").get();
  if(hasVersioned&&!versionedAttempts)throw Error('clan_cup_replay_requires_versioned_writer');
  if(versionedAttempts)migrateSqliteClanCupAttemptSchema(db,{writeTransaction});
  const currentReceipt=versionedAttempts?`(SELECT a.* FROM clan_cup_attempt_receipt_v2 a
    JOIN clan_cup_attempt_head_v2 h ON h.game=a.game AND h.attempt=a.attempt)`:'clan_cup_advancement_v1';
  const q=Object.fromEntries(Object.entries({
    game:`SELECT b.game,CASE WHEN b.game=3 THEN l.winner_entry ELSE b.left_entry END AS left_entry,
      CASE WHEN b.game=3 THEN r.winner_entry ELSE b.right_entry END AS right_entry
      FROM clan_cup_bracket_v1 b LEFT JOIN ${currentReceipt} l ON l.game=b.left_from
      LEFT JOIN ${currentReceipt} r ON r.game=b.right_from WHERE b.game=?`,
    entry:'SELECT * FROM clan_cup_entry_v1 WHERE entry_order=?',
    challenge:`SELECT ch.proposer_clan,ch.challenged_clan,a.tag AS amber_tag,b.tag AS mint_tag,
      ch.proposer_leader,ch.challenged_leader
      FROM clan_scrimmage_v1 ch
      JOIN clans_v1 a ON a.id=ch.proposer_clan AND a.owner_id=ch.proposer_leader
      JOIN clans_v1 b ON b.id=ch.challenged_clan AND b.owner_id=ch.challenged_leader
      JOIN clan_scrimmage_hold_v1 ah ON ah.clan_id=a.id AND ah.challenge_id=ch.id
      JOIN clan_scrimmage_hold_v1 bh ON bh.clan_id=b.id AND bh.challenge_id=ch.id
      WHERE ch.id=? AND ch.state='ready' AND ch.accepted_at<=? AND ch.expires_at>?`,
    slots:`SELECT x.side,x.account_id,x.account_name,x.membership_stamp,x.role,x.position
      FROM clan_scrimmage_slot_v1 x JOIN clan_scrimmage_v1 ch ON ch.id=x.challenge_id
      JOIN accounts a ON a.id=x.account_id AND a.name=x.account_name
      JOIN clan_members_v1 m ON m.account_id=x.account_id AND m.joined_at=x.joined_at
        AND m.clan_id=CASE x.side WHEN 'proposer' THEN ch.proposer_clan ELSE ch.challenged_clan END
      JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=x.account_id AND s.clan_id=m.clan_id
        AND s.stamp=x.membership_stamp
      WHERE x.challenge_id=? ORDER BY CASE x.side WHEN 'proposer' THEN 0 ELSE 1 END,x.account_id LIMIT 5`,
     byGame:versionedAttempts?`SELECT b.* FROM clan_cup_attempt_v2 b JOIN clan_cup_attempt_head_v2 h
      ON h.game=b.game AND h.attempt=b.attempt WHERE b.game=?`:'SELECT *,1 AS attempt FROM clan_cup_binding_v1 WHERE game=?',
    byChallenge:versionedAttempts?'SELECT * FROM clan_cup_attempt_v2 WHERE challenge_id=?':'SELECT *,1 AS attempt FROM clan_cup_binding_v1 WHERE challenge_id=?',
    bind:versionedAttempts?`INSERT INTO clan_cup_attempt_v2(game,challenge_id,amber_entry,mint_entry,bound_at,attempt)
      VALUES(?,?,?,?,?,?)`:`INSERT INTO clan_cup_binding_v1(game,challenge_id,amber_entry,mint_entry,bound_at)
      VALUES(?,?,?,?,?)`,
    consumed:'SELECT 1 FROM clan_team_match_v1 WHERE challenge_id=?',
    match:'SELECT * FROM clan_team_match_v1 WHERE match_id=?',
    seats:`SELECT team,position,clan_id,account_id FROM clan_team_match_seat_v1 WHERE match_serial=?
      ORDER BY CASE team WHEN 'amber' THEN 0 ELSE 1 END,position LIMIT 5`,
    attach:versionedAttempts?
      'UPDATE clan_cup_attempt_v2 SET match_serial=? WHERE game=? AND attempt=? AND match_serial IS NULL':
      'UPDATE clan_cup_binding_v1 SET match_serial=? WHERE game=? AND match_serial IS NULL',
    advancement:versionedAttempts?'SELECT * FROM clan_cup_attempt_receipt_v2 WHERE game=? AND attempt=?':
      'SELECT * FROM clan_cup_advancement_v1 WHERE game=?',
    unreconciled:versionedAttempts?`SELECT m.challenge_id,m.match_id FROM clan_cup_attempt_v2 b
      JOIN clan_team_match_v1 m ON m.serial=b.match_serial
      LEFT JOIN clan_cup_attempt_receipt_v2 a ON a.game=b.game AND a.attempt=b.attempt
      WHERE m.state IN ('finished','aborted') AND a.game IS NULL ORDER BY b.game,b.attempt LIMIT 6`:`SELECT m.challenge_id,m.match_id FROM clan_cup_binding_v1 b
      JOIN clan_team_match_v1 m ON m.serial=b.match_serial
      LEFT JOIN clan_cup_advancement_v1 a ON a.game=b.game
      WHERE m.state IN ('finished','aborted') AND a.game IS NULL ORDER BY b.game LIMIT 3`,
    settle:versionedAttempts?
      `INSERT INTO clan_cup_attempt_receipt_v2(game,match_serial,winner_entry,cause,settled_at,attempt) VALUES(?,?,?,?,?,?)`:
      `INSERT INTO clan_cup_advancement_v1(game,match_serial,winner_entry,cause,settled_at) VALUES(?,?,?,?,?)`,
    ...(versionedAttempts?{
      firstHead:'INSERT INTO clan_cup_attempt_head_v2(game,attempt) VALUES(?,1)',
      moveHead:'UPDATE clan_cup_attempt_head_v2 SET attempt=2 WHERE game=? AND attempt=1',
    }:{}),
  }).map(([name,sql])=>[name,db.prepare(sql)]));

  const assertTx=()=>{if(db.isTransaction!==true)throw Error('clan_cup_transaction_required');};
  const at=()=>{const timestamp=clock();if(!validInt(timestamp))throw RangeError('invalid_clan_cup_clock');return timestamp;};
  function pair(game){
    const row=q.game.get(game);
    if(!row||row.left_entry===null||row.right_entry===null||row.left_entry===row.right_entry)return null;
    const entries=[q.entry.get(row.left_entry),q.entry.get(row.right_entry)];
    return entries.every(Boolean)?entries:conflict();
  }
  function samePair(pair,amber,mint){
    return pair?.some(e=>e.entry_order===amber)&&pair?.some(e=>e.entry_order===mint)&&amber!==mint;
  }
  function livePair(expected,challengeId,timestamp){
    const ch=q.challenge.get(challengeId,timestamp,timestamp);
    if(!ch)return null;
    const entries=[expected.find(e=>e.clan_id===ch.proposer_clan&&e.tag===ch.amber_tag&&e.captain_id===ch.proposer_leader),
      expected.find(e=>e.clan_id===ch.challenged_clan&&e.tag===ch.mint_tag&&e.captain_id===ch.challenged_leader)];
    if(!entries.every(Boolean)||entries[0]===entries[1])return null;
    const rows=q.slots.all(challengeId);
    if(rows.length!==4||!entries.every((entry,i)=>participants(entry).every(([id,name,stamp,role],j)=>{
      const row=rows[i*2+j];
      return row.side===(i===0?'proposer':'challenged')&&row.account_id===id&&row.account_name===name&&
        row.membership_stamp===stamp&&row.role===role;
    })))return null;
    return entries;
  }
  function sameTeams(teams,entries){
    return Array.isArray(teams)&&teams.length===2&&teams.every((team,i)=>{
      const entry=entries[i];
      if(!team||!([entry.clan_id,String(entry.clan_id)].includes(team.clanId))||
        !Array.isArray(team.players)||team.players.length!==2)return false;
      const players=[...team.players].sort((a,b)=>(a?.accountId??0)-(b?.accountId??0));
      return participants(entry).every(([id,name],j)=>players[j]?.accountId===id&&players[j]?.nick===nick(name));
    });
  }
  // Private handoff for cup consent. Call in the same SQLite snapshot as
  // its read/write. This is eligibility only, never a tournament binding.
  function consentCandidateTx(data,forReplay){
    assertTx();
    if(!exact(data,['game','challengeId'])||!gameSlot(data.game)||
      !testToken(contest,data.challengeId))return invalid();
    const {game,challengeId}=data;
    if((!forReplay&&q.byGame.get(game))||q.byChallenge.get(challengeId)||q.consumed.get(challengeId))return null;
    const desired=pair(game);
    if(!desired)return null;
    const entries=livePair(desired,challengeId,at());
    if(!entries)return null;
    return Object.freeze({
      captains:Object.freeze(entries.map(entry=>Object.freeze({accountId:entry.captain_id,stamp:entry.captain_stamp}))),
      players:Object.freeze(entries.flatMap(entry=>[entry.captain_id,entry.teammate_id])),
    });
  }

  // This only attests the fresh roster. The active attempt and its exact
  // unresolved receipt must still be checked separately in this transaction.
  const replayRosterTx=data=>consentCandidateTx(data,true);
  const replayGate=versionedAttempts?makeSqliteClanCupReplayGate(db,{replayRosterTx}):null;
  const consentEligibilityTx=data=>consentCandidateTx(data,false)??replayGate?.eligibleTx(data)??null;
  function bindChallengeTx(data){
    assertTx();
    if(!exact(data,['game','challengeId','teams'])||!gameSlot(data.game)||!testToken(contest,data.challengeId)||
      !Array.isArray(data.teams))return invalid();
    const {game,challengeId,teams}=data;
    const desired=pair(game);
    if(!desired)return null;
    const timestamp=at(),entries=livePair(desired,challengeId,timestamp);
    if(!entries||!sameTeams(teams,entries))return null;
    const [amber,mint]=entries.map(e=>e.entry_order);
    const bound=q.byGame.get(game);
    if(bound?.challenge_id===challengeId)return bound.amber_entry===amber&&bound.mint_entry===mint?
      {game,challengeId}:null;
    if(q.byChallenge.get(challengeId)||q.consumed.get(challengeId))return null;
    const values=[game,challengeId,amber,mint,timestamp];
    if(versionedAttempts){
      const attempt=bound?replayGate.eligibleTx({game,challengeId})?.attempt:1;
      if(attempt!==1&&attempt!==2)return null;
      q.bind.run(...values,attempt);
      if((attempt===1?q.firstHead.run(game):q.moveHead.run(game)).changes!==1)return conflict();
    }else{
      if(bound)return null;
      q.bind.run(...values);
    }
    return {game,challengeId};
  }
  function matchingBinding(data){
    assertTx();
    if(!exact(data,['challengeId','matchId'])||!testToken(matchToken,data.matchId)||
      !testToken(contest,data.challengeId))return invalid();
    const match=q.match.get(data.matchId);
    if(!match){
      if(q.byChallenge.get(data.challengeId))return conflict();
      return null;
    }
    const bound=q.byChallenge.get(match.challenge_id);
    if(data.challengeId!==match.challenge_id&&(bound||q.byChallenge.get(data.challengeId)))return conflict();
    if(!bound)return null;
    if(!samePair(pair(bound.game),bound.amber_entry,bound.mint_entry))return conflict();
    const entries=[q.entry.get(bound.amber_entry),q.entry.get(bound.mint_entry)];
    if(!entries.every(Boolean))return conflict();
    const seats=q.seats.all(match.serial);
    if(seats.length!==4||!entries.every((entry,i)=>participants(entry).every(([id],j)=>{
      const seat=seats[2*i+j];
      return seat.team===(i===0?'amber':'mint')&&seat.position===j&&seat.clan_id===entry.clan_id&&seat.account_id===id;
    })))return conflict();
    if(!validInt(match.started_at)||match.started_at<bound.bound_at)return conflict();
    return {match,bound,entries};
  }
  function attachMatchTx(data){
    const known=matchingBinding(data);
    if(!known)return null;
    const {match,bound,entries}=known;
    const response={game:bound.game,challengeId:bound.challenge_id,matchId:match.match_id};
    if(bound.match_serial!==null)return bound.match_serial===match.serial?response:conflict();
    const current=livePair(entries,bound.challenge_id,at());
    if(match.state!=='running'||!current||current[0].entry_order!==bound.amber_entry||
      current[1].entry_order!==bound.mint_entry)
      return conflict();
    if(q.attach.run(match.serial,bound.game,...(versionedAttempts?[bound.attempt]:[])).changes!==1)return conflict();
    return response;
  }
  function settleMatchTx(data){
    const known=matchingBinding(data);
    if(!known)return null;
    const {match,bound,entries}=known;
    if(bound.match_serial!==match.serial||!validInt(match.played_at)||match.played_at<match.started_at)
      return conflict();
    const {cause,winner}=resultOf(match);
    const winningEntry=winner===null?null:entries[winner==='amber'?0:1];
    const winnerEntry=winningEntry?.entry_order??null;
    const previous=q.advancement.get(bound.game,...(versionedAttempts?[bound.attempt]:[]));
    if(previous){
      if(previous.match_serial!==match.serial||previous.winner_entry!==winnerEntry||
        previous.cause!==cause||previous.settled_at!==match.played_at)return conflict();
    }else q.settle.run(bound.game,match.serial,winnerEntry,cause,match.played_at,...(versionedAttempts?[bound.attempt]:[]));
    return {game:bound.game,challengeId:bound.challenge_id,matchId:match.match_id,
      state:winnerEntry===null?'unresolved':'advanced',cause,winnerTag:winningEntry?.tag??null};
  }
  function reconcileTerminal(){
    return writeTransaction(()=>{
      const available=q.unreconciled.all();
      for(const row of available)
        if(!settleMatchTx({challengeId:row.challenge_id,matchId:row.match_id}))return conflict();
      return available.length;
    });
  }
  return Object.freeze({bindChallengeTx,attachMatchTx,settleMatchTx,reconcileTerminal,consentEligibilityTx,replayRosterTx});
}
