const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const time=v=>Number.isSafeInteger(v)&&v>=0;

// Private readiness foundation only. No approval, start or archive writes.
// A parallel real start must check this again under BEGIN IMMEDIATE.
export function makeSqliteClanCupReplayGate(db,{replayRosterTx}={}){
 if(typeof replayRosterTx!=='function')throw TypeError('clan_cup_replay_gate_configuration');
 const head=db.prepare(`
   SELECT h.attempt, b.challenge_id, b.match_serial, m.challenge_id AS match_challenge,
     m.state, m.result_json, m.started_at, m.played_at, r.cause,r.winner_entry,r.settled_at,
     r.match_serial AS receipt_match
   FROM clan_cup_attempt_head_v2 h
   JOIN clan_cup_attempt_v2 b ON b.game=h.game AND b.attempt=h.attempt
   JOIN clan_team_match_v1 m ON m.serial=b.match_serial
   JOIN clan_cup_attempt_receipt_v2 r ON r.game=b.game AND r.attempt=b.attempt
   WHERE h.game=?
 `);
 const reused=db.prepare(`SELECT 1 FROM clan_cup_attempt_v2 WHERE challenge_id=?
   UNION ALL SELECT 1 FROM clan_team_match_v1 WHERE challenge_id=? LIMIT 1`);
 function eligibleTx(ref){
  if(!db.isTransaction)throw Error('clan_cup_transaction_required');
  if(!ref||typeof ref!=='object'||Object.keys(ref).length!==2||!Object.hasOwn(ref,'game')||
    !Object.hasOwn(ref,'challengeId')||![1,2,3].includes(ref.game)||
    typeof ref.challengeId!=='string'||!uuid.test(ref.challengeId))throw TypeError('invalid_clan_cup_replay');
  const old=head.get(ref.game);
  if(!old||old.attempt!==1||old.winner_entry!==null||!['draw','aborted'].includes(old.cause))return null;
  if(old.challenge_id!==old.match_challenge||old.match_serial!==old.receipt_match||
     !time(old.started_at)||!time(old.played_at)||old.played_at<old.started_at||old.played_at!==old.settled_at)
    throw Error('clan_cup_replay_incoherent');
  if(old.cause==='aborted'){
   if(old.state!=='aborted'||old.result_json!==null)throw Error('clan_cup_replay_incoherent');
  }else{
   let last;
   try{last=JSON.parse(old.result_json);}catch{throw Error('clan_cup_replay_incoherent');}
   if(old.state!=='finished'||last?.cause!=='time'||last?.winner!==null||
     !Array.isArray(last.teams)||last.teams.length!==2||last.teams[0]?.team!=='amber'||last.teams[1]?.team!=='mint'||
     !time(last.teams[0].score)||last.teams[0].score!==last.teams[1].score)
    throw Error('clan_cup_replay_incoherent');
  }
  if(reused.get(ref.challengeId,ref.challengeId))return null;
  const roster=replayRosterTx(ref);
  if(!roster)return null;
  return Object.freeze({game:ref.game,attempt:2,challengeId:ref.challengeId,previousChallengeId:old.challenge_id,
    previousMatchSerial:old.match_serial,captains:roster.captains,players:roster.players});
 }
 return Object.freeze({eligibleTx});
}
