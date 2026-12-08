const key=/^[A-Za-z0-9_-]{8,80}$/;
const validKey=value=>typeof value==='string'&&key.test(value);
const roomCode=/^[A-HJ-NP-Z2-9]{6}$/;
const fail=message=>{throw new RangeError(message)};
export function canonicalStart({matchId,owner,room,round,arena,seed,rulesVersion,policy,roster}){
 if(!validKey(matchId)||!validKey(owner)||typeof room!=='string'||!roomCode.test(room)||
    !Number.isSafeInteger(round)||round<1||!['night','ice'].includes(arena)||
    !Number.isInteger(seed)||seed<0||seed>0xffffffff||!validKey(rulesVersion)||!validKey(policy)||
    !Array.isArray(roster)||roster.length<1||roster.length>8)fail('invalid_start');
 const seats=new Set(),eligible=new Set();
 const participants=roster.map(({seat,account})=>{
  if(!validKey(seat)||seats.has(seat)||
     (account!==null&&(!Number.isSafeInteger(account)||account<1||eligible.has(account))))fail('invalid_roster');
  seats.add(seat);if(account!==null)eligible.add(account);return {seat,account};
 });
 if(!eligible.size)fail('not_economic');
 return JSON.stringify({matchId,owner,room,round,arena,seed,rulesVersion,policy,roster:participants});
}

// Additive local SQLite primitive. The application must hold a single
// validated authority lock before using markAbandoned; PostgreSQL is separate.
export function makeMatchLifecycle(db){
 db.exec(`CREATE TABLE IF NOT EXISTS match_lifecycle_v1(
    match_id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, start_payload TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('started','final','aborted')),
    started_at INTEGER NOT NULL, finish_payload TEXT, abort_reason TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS match_lifecycle_members_v1(
    account INTEGER NOT NULL, match_id TEXT NOT NULL REFERENCES match_lifecycle_v1(match_id) ON DELETE CASCADE,
    PRIMARY KEY(account,match_id)
  ) STRICT`);
 const startAll=db.prepare("INSERT INTO match_lifecycle_v1 (match_id,owner,start_payload,state,started_at) VALUES(?,?,?,'started',?) ON CONFLICT(match_id) DO NOTHING");
 const member=db.prepare('INSERT INTO match_lifecycle_members_v1(account,match_id) VALUES(?,?)');
 const history=db.prepare('SELECT m.* FROM match_lifecycle_members_v1 e JOIN match_lifecycle_v1 m ON m.match_id=e.match_id WHERE e.account=? ORDER BY m.started_at DESC,m.match_id DESC LIMIT 20');
 const find=db.prepare('SELECT * FROM match_lifecycle_v1 WHERE match_id=?');
 const completed=db.prepare("UPDATE match_lifecycle_v1 SET state='final',finish_payload=? WHERE match_id=? AND owner=? AND state='started'");
 const abortOthers=db.prepare("UPDATE match_lifecycle_v1 SET state='aborted',abort_reason='server_restart' WHERE owner<>? AND state='started'");
 const abortOne=db.prepare("UPDATE match_lifecycle_v1 SET state='aborted',abort_reason='roster_changed' WHERE match_id=? AND owner=? AND state='started'");
 return {
  start(descriptor,at=Date.now()){
   const canonical=canonicalStart(descriptor);
   if(!Number.isSafeInteger(at)||at<0)fail('invalid_time');
   db.exec('BEGIN IMMEDIATE');
   try{
    const inserted=startAll.run(descriptor.matchId,descriptor.owner,canonical,at).changes;
    const row=find.get(descriptor.matchId);
    if(row.start_payload!==canonical)fail('start_conflict');
    if(inserted)for(const {account} of JSON.parse(canonical).roster)if(account!==null)member.run(account,descriptor.matchId);
    db.exec('COMMIT');
    return {inserted:Boolean(inserted),state:row.state};
   }catch(error){db.exec('ROLLBACK');throw error;}
  },
  recentByAccount(account){return history.all(account);},
  read(id){const row=find.get(id);return row?{...row}:null;},
  abortRoster(id,owner){return abortOne.run(id,owner).changes;},
  markAbandoned(owner){if(!validKey(owner))fail('invalid_owner');return abortOthers.run(owner).changes;},
  final({id,owner,canonical},writeReceipt){
   if(typeof canonical!=='string'||!canonical||typeof writeReceipt!=='function')fail('invalid_final');
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=find.get(id);
    if(!row||row.owner!==owner||row.state==='aborted')fail('authority_lost');
    if(row.state==='final'){
     if(row.finish_payload!==canonical)fail('final_conflict');
     db.exec('COMMIT');return {replayed:true};
    }
    const result=writeReceipt();
    if(result&&typeof result.then==='function')fail('async_receipt_in_sqlite_transaction');
    if(completed.run(canonical,id,owner).changes!==1)fail('authority_lost');
    db.exec('COMMIT');return {replayed:false};
   }catch(error){db.exec('ROLLBACK');throw error;}
  }
 };
}
