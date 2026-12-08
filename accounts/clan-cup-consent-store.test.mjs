import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {makeSqliteClans} from './clans-sqlite.mjs';
import {makeSqliteClanScrimmage} from './clan-scrimmage-sqlite.mjs';
import {makeSqliteClanTeamRoster} from './clan-team-authority-sqlite.mjs';
import {makeSqliteClanTeamMatchStore} from './clan-team-match-store.mjs';
import {makeSqliteClanCupStore} from './clan-cup-store.mjs';
import {makeSqliteClanCupResultStore} from './clan-cup-result-store.mjs';
import {makeSqliteClanCupConsentStore} from './clan-cup-consent-store.mjs';

const names=['AlphaBoss','AlphaMate','BravoBoss','BravoMate','CharlieBoss','CharlieMate','DeltaBoss','DeltaMate','OutsideOne'];
const tags=['AA','BB','CC','DD'];
const actor=id=>()=>id;
const err=(code,status)=>error=>error.message===code&&error.status===status;
const unavailable=err('clan_cup_consent_unavailable',409);
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'snake-cup-consent-')),file=join(dir,'private.sqlite');
 let db,clans,scrimmage,roster,matches,cup,result,consent,tx;
 let at=50_000;
 const clock=()=>at;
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
   tx=fn=>{
     db.exec('BEGIN IMMEDIATE');
     try{const value=fn();db.exec('COMMIT');return value;}
     catch(error){db.exec('ROLLBACK');throw error;}
   };
   clans=makeSqliteClans(db,{now:clock,fail,writeTransaction:tx});
   scrimmage=makeSqliteClanScrimmage(db,{now:clock,fail,writeTransaction:tx});
   cup=makeSqliteClanCupStore(db,{now:clock,fail,writeTransaction:tx});
   roster=makeSqliteClanTeamRoster(db,{now:clock});
   matches=makeSqliteClanTeamMatchStore(db,{clock,writeTransaction:tx,readRoster:roster});
   result=makeSqliteClanCupResultStore(db,{clock,writeTransaction:tx});
   consent=makeSqliteClanCupConsentStore(db,{clock,writeTransaction:tx,eligibilityTx:result.consentEligibilityTx,fail});
 }
 open();
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 function add(leader,member){
   clans.mutate('invite',actor(leader),{username:names[member-1]});
   const {id}=clans.read(actor(member)).invites[0];
   clans.mutate('accept',actor(member),{id});
 }
 tags.forEach((tag,index)=>{
   const leader=index*2+1;
   clans.mutate('create',actor(leader),{name:tag+' clan',tag});add(leader,leader+1);
   cup.register(actor(leader),{teammate:names[leader]});
 });
 return {
   add,move:ms=>{at+=ms;},now:clock,db:()=>db,store:()=>consent,
   read:(accountId,data)=>consent.read(actor(accountId),data),
   approve:(accountId,data)=>consent.consent(actor(accountId),data),
   both:data=>tx(()=>consent.hasBothTx(data)),
   bind:data=>tx(()=>result.bindChallengeTx(data)),
   roster:id=>roster(id),
   start:data=>matches.start(data),
   cancel:(leader,id)=>scrimmage.mutate('cancel',actor(leader),{id}),
   remove:id=>clans.mutate('remove',actor(id),{tag:tags[(id-1)/2],username:names[id]}),
   challenge(left,right,{pending=false}={}){
     const first=id=>names[id-1],second=id=>names[id];
     const {id:challengeId,expiresAt}=scrimmage.mutate('create',actor(left),{
       opponentTag:tags[(right-1)/2],first:first(left),second:second(left),
     }).challenge;
     if(!pending)scrimmage.mutate('accept',actor(right),{id:challengeId,first:second(right),second:first(right)});
     return {challengeId,expiresAt};
   },
   reopen(){db.close();open();},
   economy:()=>({
     accounts:db.prepare('SELECT id,balance FROM accounts ORDER BY id').all(),
     ordinary:db.prepare('SELECT action_key,delta FROM ledger ORDER BY action_key').all(),
   }),
 };
}
const view=(ref,status,myConsent=false,canConsent=false)=>({...ref,status,myConsent,canConsent});
const ref=(challengeId,game=1)=>({game,challengeId});

test('only two current captains explicitly approve the same eligible slot and ready challenge; no game is reserved',t=>{
 const f=fixture(t),ordinary=f.economy();
 const r=ref(f.challenge(7,1).challengeId); // Amber captain is not slot's first seed.
 assert.throws(()=>f.read(undefined,r),err('login_required',401));
 assert.throws(()=>f.approve(1,{...r,captainId:7}),err('invalid_request',400));
 assert.throws(()=>f.read(3,r),unavailable);
 assert.throws(()=>f.read(9,r),unavailable);
 assert.throws(()=>f.approve(4,r),unavailable);
 assert.throws(()=>f.approve(2,r),err('clan_owner_required',403));
 assert.throws(()=>f.approve(1,ref(r.challengeId,2)),unavailable);
 assert.throws(()=>f.approve(1,ref(r.challengeId,3)),unavailable);
 assert.equal(f.both(r),false);
 assert.deepEqual(f.read(7,r),view(r,'none',false,true));
 assert.deepEqual(f.read(8,r),view(r,'none'));
 assert.deepEqual(f.approve(1,r),view(r,'one',true));
 assert.deepEqual(f.read(7,r),view(r,'one',false,true));
 assert.deepEqual(f.read(8,r),view(r,'one'));
 assert.equal(f.both(r),false);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_binding_v1').get().n,0);
 const oldTime=f.db().prepare('SELECT agreed_at FROM clan_cup_consent_v1 WHERE captain_id=1').get().agreed_at;
 f.move(20);
 assert.deepEqual(f.approve(1,r),view(r,'one',true));
 assert.equal(f.db().prepare('SELECT agreed_at FROM clan_cup_consent_v1 WHERE captain_id=1').get().agreed_at,oldTime);
 assert.deepEqual(f.approve(7,r),view(r,'both',true));
 assert.ok(f.both(r));
 const published=f.read(8,r);
 assert.deepEqual(published,view(r,'both'));
 assert.doesNotMatch(JSON.stringify(published),/account_id|stamp|Alpha|Delta|owner|name/i);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_binding_v1').get().n,0);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_v1').get().n,0);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_advancement_v1').get().n,0);
 assert.deepEqual(f.economy(),ordinary);
 f.reopen();
 assert.equal(f.both(r),true);
 assert.deepEqual(f.read(1,r),view(r,'both',true));
 assert.throws(()=>f.store().hasBothTx(r),/clan_cup_transaction_required/);
});

test('expired, canceled and reset challenges never inherit prior approval for the slot',t=>{
 const f=fixture(t);
 const first=f.challenge(1,7),r1=ref(first.challengeId);
 f.approve(1,r1);f.approve(7,r1);
 f.cancel(1,first.challengeId);
 assert.equal(f.both(r1),false);
 assert.throws(()=>f.read(1,r1),unavailable);
 const second=f.challenge(7,1),r2=ref(second.challengeId);
 assert.deepEqual(f.read(7,r2),view(r2,'none',false,true));
 assert.deepEqual(f.approve(7,r2),view(r2,'one',true));
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_consent_v1').get().n,1);
 f.move(second.expiresAt-f.now());
 assert.equal(f.both(r2),false);
 assert.throws(()=>f.approve(1,r2),unavailable);
 const next=f.challenge(7,1),r3=ref(next.challengeId);
 assert.deepEqual(f.read(1,r3),view(r3,'none',false,true));
 assert.equal(f.both(r3),false);
});

test('valid-looking but non-ready, wrong pair, bound and already played friendly challenges are not eligible',t=>{
 const f=fixture(t);
 const pending=ref(f.challenge(1,7,{pending:true}).challengeId);
 assert.throws(()=>f.read(1,pending),unavailable);
 assert.throws(()=>f.read(1,ref(randomUUID())),unavailable);
 f.cancel(1,pending.challengeId);
 const wrong=ref(f.challenge(1,3).challengeId);
 assert.throws(()=>f.approve(1,wrong),unavailable);
 f.cancel(1,wrong.challengeId);
 const good=ref(f.challenge(1,7).challengeId);
 assert.ok(f.bind({...good,teams:f.roster(1).teams}));
 assert.throws(()=>f.approve(1,good),unavailable);
 const played=ref(f.challenge(3,5).challengeId,2);
 assert.ok(f.start({challengeId:played.challengeId,matchId:`clan_${randomBytes(32).toString('hex')}`,teams:f.roster(3).teams}));
 assert.throws(()=>f.approve(3,played),unavailable);
});

test('remove and rejoin in the same millisecond revokes exact frozen eligibility despite identical names',t=>{
 const f=fixture(t);
 const r=ref(f.challenge(1,7).challengeId);
 assert.ok(f.approve(1,r));
 const time=f.db().prepare('SELECT joined_at FROM clan_members_v1 WHERE account_id=2').get().joined_at;
 f.remove(1);f.add(1,2);
 assert.equal(f.db().prepare('SELECT joined_at FROM clan_members_v1 WHERE account_id=2').get().joined_at,time);
 assert.throws(()=>f.approve(7,r),unavailable);
 assert.equal(f.both(r),false);
 f.cancel(1,r.challengeId);
 const replacement=ref(f.challenge(1,7).challengeId);
 assert.throws(()=>f.approve(1,replacement),unavailable);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_consent_v1').get().n,1);
});
