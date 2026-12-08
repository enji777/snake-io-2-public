const DAY_MS=24*60*60*1000;
const clock=value=>Number.isSafeInteger(value)&&value>=0;
const gameSlot=game=>game===1||game===2||game===3;

// A whole-round deadline, not a countdown for an already-started arena.
// Replay keeps the original window; the final starts its own only after
// both semifinal receipts have recorded trustworthy winners.
export function cupRoundWindow(game,{seededAt,semifinalWins=[]}={}){
 if(!gameSlot(game))throw TypeError('invalid_cup_round');
 if(seededAt===null||seededAt===undefined)return null;
 if(!clock(seededAt)||!Array.isArray(semifinalWins)||semifinalWins.length>2||
    semifinalWins.some(x=>x!==null&&(!clock(x)||x<seededAt)))throw TypeError('invalid_cup_window_source');
 if(game===3&&(semifinalWins.length!==2||semifinalWins.includes(null)))return null;
 const opensAt=game===3?Math.max(...semifinalWins):seededAt;
 const deadlineAt=opensAt+DAY_MS;
 if(!clock(deadlineAt))throw RangeError('cup_window_overflow');
 return Object.freeze({opensAt,deadlineAt});
}

export function cupRoundMayStart(window,now){
 if(!clock(now))throw TypeError('invalid_cup_window_clock');
 return window!==null&&clock(window?.opensAt)&&clock(window?.deadlineAt)&&
   now>=window.opensAt&&now<window.deadlineAt;
}

export function makeSqliteCupRoundWindows(db,{clock:now=Date.now}={}){
 if(typeof now!=='function')throw TypeError('invalid_cup_window_clock');
 const seed=db.prepare(`SELECT MAX(e.registered_at) AS seeded_at
  FROM clan_cup_entry_v1 e WHERE (SELECT count(*) FROM clan_cup_bracket_v1)=3`);
 const wins=db.prepare(`SELECT a.game,a.settled_at FROM clan_cup_attempt_receipt_v2 a
  JOIN clan_cup_attempt_head_v2 h ON h.game=a.game AND h.attempt=a.attempt
  WHERE a.game IN (1,2) AND a.cause='time' AND a.winner_entry IS NOT NULL ORDER BY a.game`);
 function read(game,time=now()){
  if(!clock(time))throw TypeError("invalid_cup_window_clock");
  const seededAt=seed.get().seeded_at;
  const semifinalWins=game===3?[null,null]:[];
  if(game===3)for(const row of wins.all())semifinalWins[row.game-1]=row.settled_at;
  const window=cupRoundWindow(game,{seededAt,semifinalWins});
  return window?Object.freeze({...window,expired:time>=window.deadlineAt}):null;
 }
 return Object.freeze({read,now,mayStart(game){const time=now();return cupRoundMayStart(read(game,time),time);}});
}
