/**
 * Additive candidate schema for cup replays. Keep the first-version receipts
 * untouched. Do not call from the old writer: integration must switch all
 * cup writes and projections together before this one-time copy is enabled.
 */
export function migrateSqliteClanCupAttemptSchema(db,{writeTransaction}={}){
 if(typeof writeTransaction!=='function')throw TypeError('clan_cup_attempt_configuration');
 const fail=()=>{throw Error('clan_cup_attempt_migration_invalid');};
 const count=(sql,...values)=>db.prepare(sql).get(...values).n;
 return writeTransaction(()=>{
  db.exec(`
   CREATE TABLE IF NOT EXISTS clan_cup_attempt_schema_v2(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    version INTEGER NOT NULL CHECK(version=2)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS clan_cup_attempt_v2(
    game INTEGER NOT NULL REFERENCES clan_cup_bracket_v1(game),
    attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 2),
    challenge_id TEXT NOT NULL UNIQUE,
    amber_entry INTEGER NOT NULL REFERENCES clan_cup_entry_v1(entry_order),
    mint_entry INTEGER NOT NULL REFERENCES clan_cup_entry_v1(entry_order),
    match_serial INTEGER UNIQUE REFERENCES clan_team_match_v1(serial),
    bound_at INTEGER NOT NULL CHECK(bound_at BETWEEN 0 AND 9007199254740991),
    CHECK(amber_entry<>mint_entry),
    PRIMARY KEY(game,attempt),
    UNIQUE(game,attempt,match_serial)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS clan_cup_attempt_receipt_v2(
    game INTEGER NOT NULL,
    attempt INTEGER NOT NULL,
    match_serial INTEGER NOT NULL UNIQUE,
    cause TEXT NOT NULL CHECK(cause IN ('time','draw','aborted')),
    winner_entry INTEGER REFERENCES clan_cup_entry_v1(entry_order),
    settled_at INTEGER NOT NULL CHECK(settled_at BETWEEN 0 AND 9007199254740991),
    CHECK((cause='time' AND winner_entry IS NOT NULL) OR (cause<>'time' AND winner_entry IS NULL)),
    PRIMARY KEY(game,attempt),
    FOREIGN KEY(game,attempt,match_serial) REFERENCES clan_cup_attempt_v2(game,attempt,match_serial)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS clan_cup_attempt_head_v2(
    game INTEGER PRIMARY KEY,
    attempt INTEGER NOT NULL,
    FOREIGN KEY(game,attempt) REFERENCES clan_cup_attempt_v2(game,attempt)
   ) STRICT;
  `);
  const versions=count('SELECT count(*) n FROM clan_cup_attempt_schema_v2 WHERE version=2');
  if(versions===1)return {applied:false};
  if(versions!==0||count('SELECT count(*) n FROM clan_cup_attempt_v2')!==0||
     count('SELECT count(*) n FROM clan_cup_attempt_receipt_v2')!==0||
     count('SELECT count(*) n FROM clan_cup_attempt_head_v2')!==0)return fail();
  const bad=count(`SELECT count(*) AS n FROM clan_cup_binding_v1 b
   LEFT JOIN clan_team_match_v1 m ON m.serial=b.match_serial
   LEFT JOIN clan_cup_advancement_v1 a ON a.game=b.game
   WHERE (b.match_serial IS NOT NULL AND
     (m.serial IS NULL OR m.challenge_id<>b.challenge_id OR m.started_at<b.bound_at))
    OR (a.game IS NOT NULL AND
     (m.serial IS NULL OR a.match_serial<>m.serial OR a.settled_at IS NOT m.played_at OR
      NOT ((a.cause='aborted' AND m.state='aborted') OR
        (a.cause IN ('time','draw') AND m.state='finished')) OR
      (a.winner_entry IS NOT NULL AND a.winner_entry NOT IN (b.amber_entry,b.mint_entry))))`);
  const detached=count(`SELECT count(*) n FROM clan_cup_advancement_v1 a
   LEFT JOIN clan_cup_binding_v1 b ON b.game=a.game WHERE b.game IS NULL`);
  if(bad||detached)return fail();
  db.exec(`
   INSERT INTO clan_cup_attempt_v2(game,attempt,challenge_id,amber_entry,mint_entry,match_serial,bound_at)
   SELECT game,1,challenge_id,amber_entry,mint_entry,match_serial,bound_at FROM clan_cup_binding_v1;
   INSERT INTO clan_cup_attempt_receipt_v2(game,attempt,match_serial,cause,winner_entry,settled_at)
   SELECT game,1,match_serial,cause,winner_entry,settled_at FROM clan_cup_advancement_v1;
   INSERT INTO clan_cup_attempt_head_v2(game,attempt) SELECT game,1 FROM clan_cup_binding_v1;
  `);
  if(count('SELECT count(*) n FROM clan_cup_binding_v1')!==count('SELECT count(*) n FROM clan_cup_attempt_v2')||
     count('SELECT count(*) n FROM clan_cup_binding_v1')!==count('SELECT count(*) n FROM clan_cup_attempt_head_v2')||
     count('SELECT count(*) n FROM clan_cup_advancement_v1')!==count('SELECT count(*) n FROM clan_cup_attempt_receipt_v2'))
   return fail();
  db.exec('INSERT INTO clan_cup_attempt_schema_v2 VALUES(1,2)');
  return {applied:true};
 });
}
