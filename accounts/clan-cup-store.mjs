const capacity=4;
const teammateCap=19;
const validId=value=>Number.isSafeInteger(value)&&value>0;
const validName=value=>typeof value==='string'&&/^[A-Za-z0-9_]{3,24}$/.test(value);
const activeEntry=`
  EXISTS (SELECT 1 FROM clans_v1 c WHERE c.id=e.clan_id AND c.tag=e.tag AND c.owner_id=e.captain_id)
  AND EXISTS (SELECT 1 FROM clan_scrimmage_member_stamp_v1 cm
    JOIN accounts a ON a.id=cm.account_id AND a.name=e.captain_name
    WHERE cm.clan_id=e.clan_id AND cm.account_id=e.captain_id AND cm.stamp=e.captain_stamp)
  AND EXISTS (SELECT 1 FROM clan_scrimmage_member_stamp_v1 tm
    JOIN accounts a ON a.id=tm.account_id AND a.name=e.teammate_name
    WHERE tm.clan_id=e.clan_id AND tm.account_id=e.teammate_id AND tm.stamp=e.teammate_stamp)
`;

const corruption=()=>{throw Error('clan_cup_store_corrupt');};

/**
 * One opt-in local friendly cup. Uses existing clan stamp migration and
 * the caller's BEGIN IMMEDIATE transaction. SQL row identity is private.
 * Before seeding, stale memberships are not valid entries; a successful
 * registration cleans them up. On seeding, everything is immutable to
 * this adapter, including preassigned final dependencies. There are no
 * result, scheduling, progression or payout paths in this block.
 */
export function makeSqliteClanCupStore(db,{now=Date.now,fail,writeTransaction}={}){
 if([now,fail,writeTransaction].some(fn=>typeof fn!=='function'))throw TypeError('clan_cup_store_configuration');
 writeTransaction(()=>db.exec(`
   CREATE TABLE IF NOT EXISTS clan_cup_entry_v1(
     entry_order INTEGER PRIMARY KEY AUTOINCREMENT,
     clan_id INTEGER NOT NULL UNIQUE CHECK(clan_id>0),
     tag TEXT NOT NULL UNIQUE CHECK(length(tag) BETWEEN 2 AND 6),
     captain_id INTEGER NOT NULL UNIQUE CHECK(captain_id>0),
     teammate_id INTEGER NOT NULL UNIQUE CHECK(teammate_id>0 AND teammate_id<>captain_id),
     captain_name TEXT NOT NULL,
     teammate_name TEXT NOT NULL,
     captain_stamp INTEGER NOT NULL CHECK(captain_stamp BETWEEN 1 AND 9007199254740991),
     teammate_stamp INTEGER NOT NULL CHECK(teammate_stamp BETWEEN 1 AND 9007199254740991),
     registered_at INTEGER NOT NULL CHECK(registered_at BETWEEN 0 AND 9007199254740991)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS clan_cup_bracket_v1(
     game INTEGER PRIMARY KEY CHECK(game BETWEEN 1 AND 3),
     left_entry INTEGER REFERENCES clan_cup_entry_v1(entry_order),
     right_entry INTEGER REFERENCES clan_cup_entry_v1(entry_order),
     left_from INTEGER REFERENCES clan_cup_bracket_v1(game),
     right_from INTEGER REFERENCES clan_cup_bracket_v1(game),
     CHECK((game IN (1,2) AND left_entry IS NOT NULL AND right_entry IS NOT NULL AND
       left_entry<>right_entry AND left_from IS NULL AND right_from IS NULL)
       OR (game=3 AND left_entry IS NULL AND right_entry IS NULL AND
         left_from IS NOT NULL AND right_from IS NOT NULL AND left_from=1 AND right_from=2))
   ) STRICT;
 `));
 const q=Object.fromEntries(Object.entries({
   actor:`SELECT c.id,c.tag,c.owner_id,a.name,s.stamp
     FROM clan_members_v1 m
     JOIN clans_v1 c ON c.id=m.clan_id
     JOIN accounts a ON a.id=m.account_id
     JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=m.account_id AND s.clan_id=m.clan_id
     WHERE a.id=?`,
   teammate:`SELECT a.id,a.name,s.stamp FROM accounts a
     JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=a.id AND s.clan_id=?
     WHERE a.name_key=? AND a.id<>?`,
   teammates:`SELECT a.name FROM clan_members_v1 m
     JOIN clan_scrimmage_member_stamp_v1 s ON s.account_id=m.account_id AND s.clan_id=m.clan_id
     JOIN accounts a ON a.id=m.account_id
     WHERE m.clan_id=? AND a.id<>? ORDER BY a.name_key,a.id LIMIT ${teammateCap}`,
   state:'SELECT count(*) AS n FROM clan_cup_bracket_v1',
   mine:`SELECT e.* FROM clan_cup_entry_v1 e WHERE e.clan_id=? AND e.tag=? AND
     ((e.captain_id=? AND e.captain_stamp=?) OR (e.teammate_id=? AND e.teammate_stamp=?))
     AND (? OR (${activeEntry}))`,
   prune:`DELETE FROM clan_cup_entry_v1 AS e WHERE NOT (${activeEntry})`,
   entries:'SELECT entry_order,captain_id,teammate_id FROM clan_cup_entry_v1 ORDER BY entry_order LIMIT 5',
   activeCount:`SELECT count(*) AS n FROM clan_cup_entry_v1 e WHERE ${activeEntry}`,
   insert:`INSERT INTO clan_cup_entry_v1(clan_id,tag,captain_id,teammate_id,captain_name,teammate_name,
     captain_stamp,teammate_stamp,registered_at) VALUES(?,?,?,?,?,?,?,?,?)`,
   seed:`INSERT INTO clan_cup_bracket_v1(game,left_entry,right_entry,left_from,right_from)
     VALUES(1,?,?,NULL,NULL),(2,?,?,NULL,NULL),(3,NULL,NULL,1,2)`,
   bracket:`SELECT b.game,l.tag AS left_tag,r.tag AS right_tag,b.left_from,b.right_from
     FROM clan_cup_bracket_v1 b LEFT JOIN clan_cup_entry_v1 l ON l.entry_order=b.left_entry
     LEFT JOIN clan_cup_entry_v1 r ON r.entry_order=b.right_entry ORDER BY b.game`,
 }).map(([name,sql])=>[name,db.prepare(sql)]));

 const unavailable=()=>fail(409,'clan_cup_unavailable');
 function who(identify){
   const id=typeof identify==='function'?identify():null;
   if(!validId(id))return fail(401,'login_required');
   return id;
 }
 function sealed(){
   const count=q.state.get().n;
   if(count!==0&&count!==3)corruption();
   return count===3;
 }
 function findMine(id,clan,isSealed){
   return clan?q.mine.get(clan.id,clan.tag,id,clan.stamp,id,clan.stamp,Number(isSealed)):null;
 }
 function view(id){
   const isSealed=sealed();
   const clan=q.actor.get(id),mine=findMine(id,clan,isSealed);
   const displayed=isSealed?q.bracket.all():[];
   if(isSealed&&(displayed.length!==3||!displayed.slice(0,2).every(m=>m.left_tag&&m.right_tag)))corruption();
   const registered=isSealed?capacity:q.activeCount.get().n;
   const captain=clan?.owner_id===id;
   const teammates=!isSealed&&captain?q.teammates.all(clan.id,id).map(row=>row.name):[];
   return {state:isSealed?'bracket':'registration',registered,capacity,
     canRegister:!isSealed&&!mine&&registered<capacity&&teammates.length>0,teammates,
     myEntry:mine?{tag:mine.tag,captain:mine.captain_name,teammate:mine.teammate_name}:null,
     bracket:displayed.map(row=>({round:row.game===3?'final':'semifinal',slot:row.game===3?1:row.game,
       teams:[row.left_tag,row.right_tag]}))};
 }
 function register(identify,data){
   if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||
     !Object.hasOwn(data,'teammate')||typeof data.teammate!=='string'||!validName(data.teammate.trim()))return fail(400,'invalid_request');
   const key=data.teammate.trim().toLowerCase();
   return writeTransaction(()=>{
     const id=who(identify);
     const captain=q.actor.get(id);
     if(!captain||captain.owner_id!==id)return fail(403,'clan_owner_required');
     if(captain.name.toLowerCase()===key)return fail(400,'invalid_request');
     const isSealed=sealed();
     const current=q.teammate.get(captain.id,key,id);
     if(!current)return unavailable();
     const mine=findMine(id,captain,isSealed);
     if(mine&&mine.captain_id===id&&mine.teammate_id===current.id&&mine.teammate_stamp===current.stamp&&
       mine.teammate_name===current.name)return view(id);
     if(isSealed||mine)return unavailable();
     q.prune.run();
     const entries=q.entries.all();
     if(entries.length>=capacity||entries.some(e=>[e.captain_id,e.teammate_id].some(p=>p===id||p===current.id)))
       return unavailable();
     const when=now();
     if(!Number.isSafeInteger(when)||when<0)throw RangeError('invalid_clan_cup_clock');
     q.insert.run(captain.id,captain.tag,id,current.id,captain.name,current.name,captain.stamp,current.stamp,when);
     if(entries.length===capacity-1){
       const seed=q.entries.all().map(row=>row.entry_order);
       if(seed.length!==capacity)corruption();
       q.seed.run(seed[0],seed[3],seed[1],seed[2]);
     }
     return view(id);
   });
 }
 function read(identify){
   // WAL read snapshot: a concurrent fourth registration cannot leave a
   // client seeing the pre-seed state and post-seed count in one DTO.
   db.exec('BEGIN');
   try{
     const answer=view(who(identify));
     db.exec('COMMIT');
     return answer;
   }catch(error){db.exec('ROLLBACK');throw error;}
 }
 function currentCaptainEntry(identify){
   const id=who(identify),clan=q.actor.get(id);
   if(!clan||clan.owner_id!==id||!sealed())return null;
   const record=findMine(id,clan,false);
   return record?{tag:record.tag,captain:record.captain_name,teammate:record.teammate_name}:null;
 }
 return Object.freeze({read,register,currentCaptainEntry});
}
export const makeSqliteClanCup=makeSqliteClanCupStore;
