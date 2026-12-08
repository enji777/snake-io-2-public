import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {makeSqliteClans} from './clans-sqlite.mjs';
import {CLAN_SCRIMMAGE_TTL_MS,clanScrimmageRequestKeys,clanScrimmageRoute,makeSqliteClanScrimmage}
 from './clan-scrimmage-sqlite.mjs';

const entries=['AlphaLead','AlphaMate','AlphaThird','BravoLead','BravoMate','BravoThird','CharlieLead','CharlieMate','OutsideOne'];
const seed=[
  [1,'First clan','AA',[2,3]],
  [4,'Second clan','BB',[5,6]],
  [7,'Third clan','CC',[8]],
];
const fail=(status,code)=>{const e=Error(code);e.status=status;throw e;};
const signed=id=>()=>id;
const err=(code,status)=>error=>error.message===code&&error.status===status;
const unavailable=err('clan_challenge_unavailable',409);
const notOwner=err('clan_owner_required',403);
const invalid=err('invalid_request',400);

function fixture(t,{persistent=false}={}){
 let at=1000;
 const dir=persistent?mkdtempSync(join(tmpdir(),'snake-scrimmage-')):null;
 if(dir)t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=dir?join(dir,'private.sqlite'):':memory:';
 const open=()=>new DatabaseSync(file);
 let db=open(),clans,scrimmage,writeTransaction;
 t.after(()=>db.close());
 const now=()=>at;
 function connect(){
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=250;');
  writeTransaction=fn=>{
   db.exec('BEGIN IMMEDIATE');
   try{const value=fn();db.exec('COMMIT');return value;}
   catch(error){db.exec('ROLLBACK');throw error;}
  };
  clans=makeSqliteClans(db,{now,fail,writeTransaction});
 }
 db.exec(`CREATE TABLE accounts(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL UNIQUE,
     balance INTEGER NOT NULL CHECK(balance>=0)) STRICT`);
 const account=db.prepare('INSERT INTO accounts VALUES(?,?,?,?)');
 entries.forEach((name,i)=>account.run(i+1,name,name.toLowerCase(),101+i));
 connect();
 const add=(leader,member)=>{
  clans.mutate('invite',signed(leader),{username:entries[member-1]});
  const {[0]:invite}=clans.read(signed(member)).invites;
  assert.ok(invite);
  clans.mutate('accept',signed(member),{id:invite.id});
 };
 for(const [leader,name,tag,members] of seed){
  clans.mutate('create',signed(leader),{name,tag});
  for(const id of members)add(leader,id);
 }
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'clan_scrimmage_%'").get().n,0);
 function enable(){scrimmage=makeSqliteClanScrimmage(db,{now,fail,writeTransaction});}
 enable();
 return {
  db:()=>db,
  now,move:ms=>{at+=ms;},
  read:id=>scrimmage.read(signed(id)),
  mutate:(action,id,body)=>scrimmage.mutate(action,signed(id),body),
  existing:(action,id,body)=>clans.mutate(action,signed(id),body),
  add,
  reopen(){db.close();db=open();connect();enable();},
 };
}
const offer=(f,body={opponentTag:'BB',first:'AlphaLead',second:'AlphaMate'})=>f.mutate('create',1,body);
const accept=(f,id,first='BravoLead',second='BravoMate')=>f.mutate('accept',4,{id,first,second});

test('opt-in routes declare exact request shapes; no accidental path alias',()=>{
 assert.equal(clanScrimmageRoute('/api/account/clan/challenges','GET'),'view');
 assert.equal(clanScrimmageRoute('/api/account/clan/challenges','POST'),'create');
 assert.equal(clanScrimmageRoute('/api/account/clan/challenges/accept','POST'),'accept');
 assert.equal(clanScrimmageRoute('/api/account/clan/challenges/cancel','POST'),'cancel');
 for(const [path,method] of [['/api/account/clan/challenges/','GET'],['/api/account/clan/challenges/accept','GET'],
  ['/api/account/clan/challenges/cancel','DELETE'],['/api/account/clan/challenges?tag=AA','GET']])
   assert.equal(clanScrimmageRoute(path,method),null);
 assert.deepEqual(clanScrimmageRequestKeys,{create:['opponentTag','first','second'],accept:['id','first','second'],cancel:['id']});
});

test('two leaders reserve and freeze four distinct registered accounts; outsiders cannot inspect or mutate',t=>{
 const f=fixture(t);
 const balances=()=>f.db().prepare('SELECT balance FROM accounts ORDER BY id').all();
 const before=balances();
 assert.deepEqual(f.read(9),{clan:null,roster:[],challenge:null});
 assert.deepEqual(f.read(7),{clan:{name:'Third clan',tag:'CC',role:'owner'},
  roster:[{name:'CharlieLead'},{name:'CharlieMate'}],challenge:null});
 assert.throws(()=>f.mutate('create',2,{opponentTag:'BB',first:'AlphaLead',second:'AlphaMate'}),notOwner);
 assert.throws(()=>offer(f,{opponentTag:'BB',first:'AlphaLead',second:'alphalead'}),invalid);
 assert.throws(()=>offer(f,{opponentTag:'<b>',first:'AlphaLead',second:'AlphaMate'}),invalid);
 for(const [opponentTag,first,second] of [['ZZ','AlphaLead','AlphaMate'],['AA','AlphaLead','AlphaMate'],
  ['BB','AlphaLead','BravoLead'],['BB','AlphaLead','OutsideOne']]){
   assert.throws(()=>offer(f,{opponentTag,first,second}),unavailable);
 }

 const outgoing=offer(f,{opponentTag:'bb',first:'alphalead',second:'ALPHAMATE'});
 assert.equal(outgoing.clan.role,'owner');
 assert.deepEqual(outgoing.roster,[{name:'AlphaLead'},{name:'AlphaMate'},{name:'AlphaThird'}]);
 const {id,expiresAt}=outgoing.challenge;
 assert.match(id,/^[a-f0-9-]{36}$/);
 assert.equal(expiresAt,f.now()+CLAN_SCRIMMAGE_TTL_MS);
 assert.deepEqual(outgoing.challenge,{id,state:'pending',outgoing:true,opponentTag:'BB',
  ownRoster:['AlphaLead','AlphaMate'],opponentRoster:[],expiresAt});
 assert.deepEqual(f.read(4).challenge,{id,state:'pending',outgoing:false,opponentTag:'AA',
  ownRoster:[],opponentRoster:['AlphaLead','AlphaMate'],expiresAt});
 assert.deepEqual(f.read(5).challenge,f.read(4).challenge); // Current clan mate can see, not act.
 assert.equal(f.read(5).clan.role,'member');
 for(const outsider of [7,8,9])assert.equal(f.read(outsider).challenge,null);
 assert.throws(()=>f.mutate('accept',5,{id,first:'BravoLead',second:'BravoMate'}),notOwner);
 assert.throws(()=>f.mutate('accept',7,{id,first:'CharlieLead',second:'CharlieMate'}),unavailable);
 assert.throws(()=>f.mutate('cancel',7,{id}),unavailable);
 assert.throws(()=>f.mutate('cancel',4,{id:randomUUID()}),unavailable);
 assert.throws(()=>f.mutate('accept',1,{id,first:'AlphaLead',second:'AlphaMate'}),unavailable);
 assert.throws(()=>f.mutate('create',7,{opponentTag:'BB',first:'CharlieLead',second:'CharlieMate'}),unavailable);
 assert.throws(()=>f.mutate('create',4,{opponentTag:'CC',first:'BravoLead',second:'BravoMate'}),unavailable);
 assert.throws(()=>offer(f),unavailable);
 assert.throws(()=>accept(f,id,'BravoLead','bravolead'),invalid);
 assert.throws(()=>accept(f,id,'BravoLead','AlphaLead'),unavailable);
 const ready=accept(f,id,'bravolead','BRAVOMATE');
 assert.deepEqual(ready.challenge,{id,state:'ready',outgoing:false,opponentTag:'AA',
  ownRoster:['BravoLead','BravoMate'],opponentRoster:['AlphaLead','AlphaMate'],expiresAt});
 assert.deepEqual(accept(f,id),ready);
 assert.throws(()=>accept(f,id,'BravoLead','BravoThird'),unavailable);
 const stored=f.db().prepare(`SELECT side,position,account_id,account_name,role FROM clan_scrimmage_slot_v1
  WHERE challenge_id=? ORDER BY side,position`).all(id).map(row=>({...row}));
 assert.deepEqual(stored,[
  {side:'challenged',position:0,account_id:4,account_name:'BravoLead',role:'owner'},
  {side:'challenged',position:1,account_id:5,account_name:'BravoMate',role:'member'},
  {side:'proposer',position:0,account_id:1,account_name:'AlphaLead',role:'owner'},
  {side:'proposer',position:1,account_id:2,account_name:'AlphaMate',role:'member'},
 ]);
 assert.deepEqual(balances(),before);
 assert.equal(JSON.stringify(ready).includes('account_id'),false);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_hold_v1').get().n,2);
 assert.throws(()=>f.mutate('cancel',5,{id}),notOwner);
 assert.equal(f.mutate('cancel',4,{id}).challenge,null);
 assert.equal(f.read(1).challenge,null);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_slot_v1').get().n,0);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_hold_v1').get().n,0);
});

test('pending snapshots fail closed on roster or leader changes and either new leader can clear a stale hold',t=>{
 const f=fixture(t);
 const first=offer(f).challenge.id;
 const joined=()=>f.db().prepare('SELECT joined_at FROM clan_members_v1 WHERE account_id=2').get().joined_at;
 const originalTime=joined();
 f.existing('remove',1,{tag:'AA',username:'AlphaMate'});
 assert.throws(()=>accept(f,first),unavailable);
 f.add(1,2); // Fixed clock: identical joined_at before and after a real remove/rejoin.
 assert.equal(joined(),originalTime);
 assert.throws(()=>accept(f,first),unavailable);
 const captured=f.db().prepare('SELECT membership_stamp FROM clan_scrimmage_slot_v1 WHERE challenge_id=? AND account_id=2').get(first);
 const current=f.db().prepare('SELECT stamp FROM clan_scrimmage_member_stamp_v1 WHERE account_id=2').get();
 assert.ok(current.stamp>captured.membership_stamp);
 assert.equal(f.mutate('cancel',4,{id:first}).challenge,null);

 const second=offer(f).challenge.id;
 f.existing('transfer',1,{tag:'AA',username:'AlphaThird'});
 assert.throws(()=>accept(f,second),unavailable);
 assert.throws(()=>f.mutate('cancel',1,{id:second}),notOwner);
 assert.equal(f.mutate('cancel',3,{id:second}).challenge,null);

 const third=f.mutate('create',3,{opponentTag:'BB',first:'AlphaThird',second:'AlphaMate'}).challenge.id;
 f.existing('transfer',4,{tag:'BB',username:'BravoThird'});
 assert.throws(()=>accept(f,third),notOwner);
 assert.throws(()=>f.mutate('accept',6,{id:third,first:'BravoThird',second:'BravoMate'}),unavailable);
 assert.equal(f.mutate('cancel',6,{id:third}).challenge,null);
 assert.equal(f.read(3).challenge,null);
});

test('a ready reservation survives reopening, stays frozen, and expires without starting a game',t=>{
 const f=fixture(t,{persistent:true});
 const {id,expiresAt}=offer(f).challenge;
 accept(f,id);
 const snapshot=f.read(4).challenge;
 f.reopen();
 assert.deepEqual(f.read(4).challenge,snapshot);
 assert.deepEqual(f.read(1).challenge.ownRoster,['AlphaLead','AlphaMate']);
 // Changing the actual clan later cannot rewrite the already-frozen roster.
 f.existing('remove',1,{tag:'AA',username:'AlphaMate'});
 assert.deepEqual(f.read(4).challenge,snapshot);
 assert.deepEqual(f.read(2),{clan:null,roster:[],challenge:null});
 f.move(expiresAt-f.now()-1);
 assert.equal(f.read(4).challenge.id,id);
 f.move(1);
 assert.equal(f.read(4).challenge,null);
 assert.throws(()=>accept(f,id),unavailable);
 const fresh=f.mutate('create',7,{opponentTag:'BB',first:'CharlieLead',second:'CharlieMate'});
 assert.notEqual(fresh.challenge.id,id);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_v1').get().n,1);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_hold_v1').get().n,2);
 assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_slot_v1').get().n,2);
});


test('upgrading old unstamped slots rejects pending rosters but preserves already-ready snapshots',t=>{
 for(const alreadyReady of [false,true]){
  const f=fixture(t,{persistent:true});
  const {id}=offer(f).challenge;
  if(alreadyReady)accept(f,id);
  const oldView=f.read(4);
  // Restore exactly the old slot shape and remove all added stamp objects;
  // the existing pending/ready rows themselves are not rewritten.
  f.db().exec(`
    DROP TRIGGER clan_scrimmage_member_stamp_insert_v1;
    DROP TRIGGER clan_scrimmage_member_stamp_delete_v1;
    DROP TRIGGER clan_scrimmage_member_stamp_update_v1;
    DROP TABLE clan_scrimmage_member_stamp_v1;
    ALTER TABLE clan_scrimmage_slot_v1 DROP COLUMN membership_stamp;
  `);
  f.reopen();
  assert.deepEqual(f.read(4),oldView);
  const pendingSlots=f.db().prepare('SELECT membership_stamp FROM clan_scrimmage_slot_v1 WHERE challenge_id=?').all(id);
  assert.ok(pendingSlots.length>=2&&pendingSlots.every(p=>p.membership_stamp===null));
  const live=f.db().prepare('SELECT stamp FROM clan_scrimmage_member_stamp_v1 WHERE account_id=2').get();
  assert.ok(live.stamp>0);
  if(alreadyReady)assert.deepEqual(accept(f,id),oldView);
  else assert.throws(()=>accept(f,id),unavailable);
  assert.equal(f.mutate('cancel',4,{id}).challenge,null);
  const replacement=offer(f).challenge.id;
  assert.equal(accept(f,replacement).challenge.state,'ready');
  assert.equal(f.db().prepare('SELECT count(*) AS n FROM clan_scrimmage_slot_v1 WHERE membership_stamp IS NOT NULL').get().n,4);
 }
});
