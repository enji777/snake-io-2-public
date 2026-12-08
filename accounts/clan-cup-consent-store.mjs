const contest=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=value=>Number.isSafeInteger(value)&&value>0;
const validKey=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===2&&
  Object.hasOwn(value,'game')&&Object.hasOwn(value,'challengeId')&&id(value.game)&&value.game<=3&&
  typeof value.challengeId==='string'&&contest.test(value.challengeId);
const role=(eligibility,accountId)=>eligibility.captains.findIndex(c=>c.accountId===accountId);

/**
 * Optional private record of two explicit cup approvals. A write only
 * records consent to the exact currently eligible existing challenge.
 * Neither approval reserves the slot, changes friendly readiness, nor
 * creates or awards a match. At most two rows per bracket slot.
 */
export function makeSqliteClanCupConsentStore(db,{clock=Date.now,writeTransaction,eligibilityTx,canWriteTx=()=>true,withdrawEnabled=false,fail}={}){
  if([clock,writeTransaction,eligibilityTx,canWriteTx,fail].some(fn=>typeof fn!=='function'))
    throw TypeError('clan_cup_consent_store_configuration');
  db.prepare('SELECT 1 FROM clan_cup_bracket_v1 LIMIT 0');
  writeTransaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS clan_cup_consent_v1(
      game INTEGER NOT NULL REFERENCES clan_cup_bracket_v1(game),
      challenge_id TEXT NOT NULL,
      side INTEGER NOT NULL CHECK(side IN (0,1)),
      captain_id INTEGER NOT NULL CHECK(captain_id BETWEEN 1 AND 9007199254740991),
      captain_stamp INTEGER NOT NULL CHECK(captain_stamp BETWEEN 1 AND 9007199254740991),
      agreed_at INTEGER NOT NULL CHECK(agreed_at BETWEEN 0 AND 9007199254740991),
      PRIMARY KEY(game,side),
      UNIQUE(game,captain_id)
    ) STRICT;
  `));
  if(withdrawEnabled)writeTransaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS clan_cup_withdraw_v1(
      challenge_id TEXT PRIMARY KEY,
      game INTEGER NOT NULL REFERENCES clan_cup_bracket_v1(game),
      captain_id INTEGER NOT NULL CHECK(captain_id>0),
      withdrawn_at INTEGER NOT NULL CHECK(withdrawn_at BETWEEN 0 AND 9007199254740991)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS clan_cup_withdraw_game_v1 ON clan_cup_withdraw_v1(game);
  `));
  const hasWithdraw=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='clan_cup_withdraw_v1' AND type='table'").get();
  const currentWithdrawal=hasWithdraw?db.prepare('SELECT game,captain_id FROM clan_cup_withdraw_v1 WHERE challenge_id=?'):null;
  const q=Object.fromEntries(Object.entries({
    list:`SELECT side,captain_id,captain_stamp FROM clan_cup_consent_v1 WHERE game=? AND challenge_id=? ORDER BY side`,
    discard:`DELETE FROM clan_cup_consent_v1 WHERE game=? AND challenge_id<>?`,
    insert:`INSERT INTO clan_cup_consent_v1(game,challenge_id,side,captain_id,captain_stamp,agreed_at)
      VALUES(?,?,?,?,?,?)`,
    ...(withdrawEnabled?{
      withdrawals:'SELECT count(*) AS n FROM clan_cup_withdraw_v1 WHERE game=?',
      withdraw:'INSERT INTO clan_cup_withdraw_v1(challenge_id,game,captain_id,withdrawn_at) VALUES(?,?,?,?)',
    }:{}),
  }).map(([name,sql])=>[name,db.prepare(sql)]));
  const unavailable=()=>fail(409,'clan_cup_consent_unavailable');
  function who(identify){
    const value=typeof identify==='function'?identify():null;
    if(!id(value))return fail(401,'login_required');
    return value;
  }
  function key(data){
    if(!validKey(data))return fail(400,'invalid_request');
    return {game:data.game,challengeId:data.challengeId};
  }
  const isWithdrawn=challengeId=>Boolean(currentWithdrawal?.get(challengeId));
  function eligibility(ref){
    if(isWithdrawn(ref.challengeId))return null;
    const e=eligibilityTx(ref);
    if(e===null)return null;
    if(!Array.isArray(e?.players)||e.players.length!==4||e.players.some(n=>!id(n))||new Set(e.players).size!==4||
      !Array.isArray(e.captains)||e.captains.length!==2||e.captains[0]?.accountId===e.captains[1]?.accountId||
      !e.captains.every(c=>e.players.includes(c?.accountId)&&id(c?.stamp)))
      throw Error('clan_cup_consent_eligibility_corrupt');
    return e;
  }
  function readAgreements({game,challengeId},e){
    const rows=q.list.all(game,challengeId);
    return rows.filter(r=>e.captains[r.side]?.accountId===r.captain_id&&e.captains[r.side].stamp===r.captain_stamp);
  }
  function view(ref,e,accountId){
    const agreed=readAgreements(ref,e),side=role(e,accountId);
    const myConsent=agreed.some(r=>r.side===side);
    return {...ref,status:['none','one','both'][agreed.length],myConsent,canConsent:side>=0&&!myConsent};
  }
  function member(ref,accountId){
    const e=eligibility(ref);
    if(!e||!e.players.includes(accountId))return unavailable();
    return e;
  }
  function read(identify,data){
    db.exec('BEGIN');
    try{
      const accountId=who(identify);
      const ref=key(data);
      const result=view(ref,member(ref,accountId),accountId);
      db.exec('COMMIT');
      return result;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function consent(identify,data){
    return writeTransaction(()=>{
      const accountId=who(identify);
      const ref=key(data);
      const e=member(ref,accountId);
      const side=role(e,accountId);
      if(side<0)return fail(403,'clan_owner_required');
      if(canWriteTx(ref)!==true)return unavailable();
      const status=view(ref,e,accountId);
      if(status.myConsent)return status; // Never refresh timestamp or duplicate.
      const when=clock();
      if(!Number.isSafeInteger(when)||when<0)throw RangeError('invalid_clan_cup_consent_clock');
      q.discard.run(ref.game,ref.challengeId);
      q.insert.run(ref.game,ref.challengeId,side,accountId,e.captains[side].stamp,when);
      return view(ref,e,accountId);
    });
  }
  function hasBothTx(data){
    if(db.isTransaction!==true)throw Error('clan_cup_transaction_required');
    const ref=key(data),e=eligibility(ref);
    return !!e&&readAgreements(ref,e).length===2;
  }
  function withdraw(identify,data){
    return writeTransaction(()=>{
      const accountId=who(identify),ref=key(data),old=currentWithdrawal.get(ref.challengeId);
      if(old)return old.game===ref.game&&old.captain_id===accountId?null:unavailable();
      const e=member(ref,accountId),side=role(e,accountId);
      if(side<0)return fail(403,'clan_owner_required');
      if(!view(ref,e,accountId).myConsent||canWriteTx(ref)!==true||q.withdrawals.get(ref.game).n>=8)
        return unavailable();
      const when=clock();
      if(!Number.isSafeInteger(when)||when<0)throw RangeError('invalid_clan_cup_consent_clock');
      // Never reactivate this challenge after a withdrawal. A new challenge ID
      // is a fresh arena readiness scope even if both lineups are unchanged.
      q.withdraw.run(ref.challengeId,ref.game,accountId,when);
      return null;
    });
  }
  return Object.freeze({read,consent,hasBothTx,...(hasWithdraw?{isWithdrawn}:{}),...(withdrawEnabled?{withdraw}:{})});
}
