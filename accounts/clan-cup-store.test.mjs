import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {makeSqliteClans} from './clans-sqlite.mjs';
import {makeSqliteClanScrimmage} from './clan-scrimmage-sqlite.mjs';
import {makeSqliteClanCupStore} from './clan-cup-store.mjs';

const names=['AlphaBoss','AlphaMate','BravoBoss','BravoMate','CharlieBoss','CharlieMate','DeltaBoss','DeltaMate',
 'EchoBoss','EchoMate','OutsideOne','AlphaExtra'];
const tags=['AA','BB','CC','DD','EE'];
const actor=id=>()=>id;
const err=(code,status)=>error=>error.message===code&&error.status===status;
const unavailable=err('clan_cup_unavailable',409);
const invalid=err('invalid_request',400);

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'snake-clan-cup-'));
 const file=join(dir,'cup.sqlite');
 let db,clans,cup;
 const now=()=>10_000; // Tests intentionally register, leave and return within the same ms.
 const fail=(status,code)=>{const e=Error(code);e.status=status;throw e;};
 function open(){
   db=new DatabaseSync(file);
   db.exec(`PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL UNIQUE,
       balance INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS ledger(action_key TEXT PRIMARY KEY,delta INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO ledger VALUES('ordinary:sentinel',29)`);
   const add=db.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?,?,?)');
   names.forEach((name,index)=>add.run(index+1,name,name.toLowerCase(),100+index));
   const writeTransaction=fn=>{
     db.exec('BEGIN IMMEDIATE');
     try{const value=fn();db.exec('COMMIT');return value;}
     catch(error){db.exec('ROLLBACK');throw error;}
   };
   clans=makeSqliteClans(db,{now,fail,writeTransaction});
   makeSqliteClanScrimmage(db,{now,fail,writeTransaction});
   cup=makeSqliteClanCupStore(db,{now,fail,writeTransaction});
 }
 open();
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 function add(owner,member){
   clans.mutate('invite',actor(owner),{username:names[member-1]});
   const {id}=clans.read(actor(member)).invites[0];
   clans.mutate('accept',actor(member),{id});
 }
 tags.forEach((tag,index)=>{
   const id=index*2+1;
   clans.mutate('create',actor(id),{name:tag+' clan',tag});
   add(id,id+1);
 });
 add(1,12);
 return {
  db:()=>db,add,
  read:id=>cup.read(actor(id)),
  register:(owner,teammate=names[owner])=>cup.register(actor(owner),{teammate}),
  raw:(owner,body)=>cup.register(actor(owner),body),
  remove:(leader,tag,member)=>clans.mutate('remove',actor(leader),{tag,username:names[member-1]}),
  reopen(){db.close();open();},
  economy:()=>({
    accounts:db.prepare('SELECT id,balance FROM accounts ORDER BY id').all(),
    ordinary:db.prepare('SELECT action_key,delta FROM ledger ORDER BY action_key').all(),
  }),
 };
}
const view=(extra={})=>({state:'registration',registered:0,capacity:4,canRegister:false,teammates:[],myEntry:null,bracket:[],...extra});
const expectedBracket=[
 {round:'semifinal',slot:1,teams:['DD','CC']},
 {round:'semifinal',slot:2,teams:['BB','AA']},
 {round:'final',slot:1,teams:[null,null]},
];

test('captains alone sign up themselves plus an exact current clan mate; names are participant-private',t=>{
 const f=fixture(t);
 assert.throws(()=>f.read(undefined),err('login_required',401));
 assert.deepEqual(f.read(11),view());
 assert.deepEqual(f.read(1),view({canRegister:true,teammates:['AlphaExtra','AlphaMate']}));
 assert.deepEqual(f.read(2),view());
 for(const bad of [{},{teammate:'AlphaMate',accountId:2},{teammate:'AlphaBoss'},{teammate:{}},
  {teammate:{trim:12}},{teammate:'invalid-html#'}])assert.throws(()=>f.raw(1,bad),invalid);
 assert.throws(()=>f.register(2,'AlphaExtra'),err('clan_owner_required',403));
 assert.throws(()=>f.register(1,'BravoMate'),unavailable);
 assert.throws(()=>f.register(1,'OutsideOne'),unavailable);
 const first=f.register(1,' alphamate ');
 assert.deepEqual(first,view({registered:1,teammates:['AlphaExtra','AlphaMate'],
  myEntry:{tag:'AA',captain:'AlphaBoss',teammate:'AlphaMate'}}));
 assert.deepEqual(f.register(1,'ALPHAMATE'),first);
 assert.throws(()=>f.register(1,'AlphaExtra'),unavailable);
 assert.deepEqual(f.read(2).myEntry,first.myEntry);
 assert.deepEqual(f.read(12),view({registered:1}));
 assert.deepEqual(f.read(11),view({registered:1}));
 assert.equal(f.read(3).myEntry,null);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_entry_v1').get().n,1);
});

test('same-clock FIFO seeds exactly four registered clans; frozen dependencies survive restart without results',t=>{
 const f=fixture(t),before=f.economy();
 for(const [i,captain] of [7,3,1,5].entries()){
   const received=f.register(captain);
   assert.equal(received.registered,i+1);
   if(i<3)assert.deepEqual(received.bracket,[]);
 }
 const bracket=f.read(11);
 assert.deepEqual(bracket,view({state:'bracket',registered:4,bracket:expectedBracket}));
 assert.equal(f.read(7).teammates.length,0);
 assert.deepEqual(f.read(1).myEntry,{tag:'AA',captain:'AlphaBoss',teammate:'AlphaMate'});
 assert.deepEqual(f.read(2).bracket,expectedBracket);
 for(const name of names)assert.equal(JSON.stringify(bracket).includes(name),false);
 assert.doesNotMatch(JSON.stringify(bracket),/clanId|accountId|stamp|winner|score/i);
 assert.throws(()=>f.register(9),unavailable);
 assert.equal(f.register(1).state,'bracket'); // An exact repeat doesn't overwrite seeds.
 const dependencies=f.db().prepare('SELECT left_from,right_from FROM clan_cup_bracket_v1 WHERE game=3').get();
 assert.deepEqual({...dependencies},{left_from:1,right_from:2});
 f.remove(1,'AA',2);f.add(1,2);
 assert.equal(f.read(2).myEntry,null); // A new membership does not impersonate a frozen entry.
 assert.deepEqual(f.read(11),bracket);
 f.reopen();
 assert.deepEqual(f.read(11),bracket);
 assert.equal(f.read(2).myEntry,null);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_entry_v1').get().n,4);
 assert.deepEqual(f.economy(),before);
});

test('same-ms replacement before seeding is stale and must re-register at end of FIFO',t=>{
 const f=fixture(t);
 f.register(1); f.register(3); f.register(5);
 const before=f.db().prepare('SELECT teammate_stamp FROM clan_cup_entry_v1 WHERE captain_id=1').get().teammate_stamp;
 f.remove(1,'AA',2);f.add(1,2);
 assert.equal(f.read(11).registered,2);
 assert.equal(f.read(1).myEntry,null);
 assert.equal(f.read(1).canRegister,true);
 assert.equal(f.register(7).state,'registration');
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_entry_v1').get().n,3);
 assert.deepEqual(f.register(1).bracket,[
  {round:'semifinal',slot:1,teams:['BB','AA']},
  {round:'semifinal',slot:2,teams:['CC','DD']},
  {round:'final',slot:1,teams:[null,null]},
 ]);
 const after=f.db().prepare('SELECT teammate_stamp FROM clan_cup_entry_v1 WHERE captain_id=1').get().teammate_stamp;
 assert.ok(after>before);
});

test('failed fourth registration rolls back entry and all staged seed rows',t=>{
 const f=fixture(t);
 for(const id of [7,3,1])f.register(id);
 f.db().exec(`CREATE TEMP TRIGGER fixture_fail_final_seed BEFORE INSERT ON clan_cup_bracket_v1
    WHEN NEW.game=3 BEGIN SELECT RAISE(FAIL,'fixture final seed interrupted'); END`);
 assert.throws(()=>f.register(5),/fixture final seed interrupted/);
 assert.equal(f.read(5).state,'registration');
 assert.equal(f.read(5).registered,3);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_bracket_v1').get().n,0);
 f.db().exec('DROP TRIGGER fixture_fail_final_seed');
 assert.deepEqual(f.register(5).bracket,expectedBracket);
});
