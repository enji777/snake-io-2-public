import {requireDemoAccountEconomyProfile} from './account-economy-profile.mjs';
import {CATALOG} from '../online/public/skins.js';
import {purchaseExpectations,purchasePriceError} from './purchase-guard.mjs';
import {exactRecoveryBody,localRecoveryOrigin,makeRecoveryHttp} from './recovery-http.mjs';
import {ACCOUNT_EXPORT_LOCAL_PATH,ACCOUNT_EXPORT_LOCAL_CSRF_PATH,makeAccountExportLocalHttp} from './account-export-local-http.mjs';
import {makeRecoveryService} from './recovery-service.mjs';
import {makeSQLiteRecoveryRepository} from './recovery-sqlite.mjs';
import {checkLogoutAllCsrf,checkLogoutAllOrigin,logoutAllCsrf,logoutAllOrigin} from './session-revocation.mjs';
import {canonicalFinal} from './match-final.mjs';
import {makeMatchHistoryPager,MATCH_HISTORY_PAGE_SIZE} from './match-history-cursor.mjs';
import {makeMatchLifecycle} from './match-lifecycle.mjs';
import {clanOriginAllowed,clanRequestKeys,clanRoute,makeSqliteClans} from './clans-sqlite.mjs';
import {clanScrimmageRequestKeys,clanScrimmageRoute,makeSqliteClanScrimmage} from './clan-scrimmage-sqlite.mjs';
import {makeSqliteClanTeamRoster} from './clan-team-authority-sqlite.mjs';
import {makeSqliteClanTeamMatchStore} from './clan-team-match-store.mjs';
import {makeSqliteClanCup} from './clan-cup-store.mjs';
import {makeSqliteClanCupResultStore} from './clan-cup-result-store.mjs';
import {makeSqliteClanCupConsentStore} from './clan-cup-consent-store.mjs';
import {makeSqliteClanCupProgressStore} from './clan-cup-progress-store.mjs';
import {makeSqliteCupRoundWindows} from './clan-cup-window.mjs';
import {makeClanCupChallengeDraft} from './clan-cup-challenge-draft.mjs';
import {ensureDisplayName,makeProgress} from './progress.mjs';
import {fairTable} from './fair-play.mjs';
import {makeAdmin} from './admin.mjs';
import {claimMatchAuthority} from './match-authority.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {PASSWORD_KDF,makePasswordRecord,sameVerifiedPassword,validLoginPassword,validRegistrationPassword,verifyPasswordRecord} from './password-kdf.mjs';
const DAY = 86_400_000;
const LIMIT = 1_000_000_000;
const COOKIE = 'snake_session';
const TOKEN = /^[a-f0-9]{64}$/;
const PURCHASE_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const issueToken = () => randomBytes(32).toString('hex');
const username = value => typeof value === 'string' && /^[a-zA-Z0-9_]{3,24}$/.test(value) ? value : null;
class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const fail = (status, code) => { throw new HttpError(status, code); };

function reply(res, status, data, headers = {}) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff', ...headers});
  res.end(JSON.stringify(data));
}
async function readJson(req,exactStringKeys) {
  if (String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') fail(415,'json_required');
  let length = 0;
  let large = false;
  const parts = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) large = true;
    if (!large) parts.push(chunk);
  }
  if (large) fail(413,'body_too_large');
  const bytes=Buffer.concat(parts);
  if(exactStringKeys)return exactRecoveryBody(bytes,exactStringKeys,fail);
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); }
  catch { fail(400,'invalid_json'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400,'object_required');
  return data;
}

export function createAccounts({dbPath=':memory:',durableSimulation=false,...options}={}) {
  const economy=requireDemoAccountEconomyProfile(options.accountEconomyProfile);
  const authority=durableSimulation&&dbPath!==':memory:'?claimMatchAuthority(dbPath):null;
  let db;
  try {
    db=new DatabaseSync(authority?.path??dbPath);
    return initializeAccounts(db,authority,options,economy);
  }catch(error){
    try{db?.close();}finally{authority?.close();}
    throw error;
  }
}
function initializeAccounts(db,authority,{secureCookies=false,publicOrigin,sessionRevocationEnabled=false,recoveryEnabled=false,accountExportEnabled=false,clansEnabled=false,clanScrimmageEnabled=false,clanTeamPlayEnabled=false,clanTeamHistoryEnabled=false,clanCupEnabled=false,clanCupConsentEnabled=false,clanCupPlayEnabled=false,clanCupReplayEnabled=false,clanCupDeadlineEnabled=false,clanCupWithdrawEnabled=false,clanCupDraftEnabled=false,tournamentSessionCookie=false,progressEnabled=true,dailyMatchCoinCap=null,adminTokenHash=null,backupDir=null,now=Date.now,onError=()=>{}},economy) {
  if(tournamentSessionCookie===true&&(!clanCupDraftEnabled||!authority||secureCookies||publicOrigin))
   throw Error('tournament_cookie_requires_owned_local_cup');
  const accountCookie=tournamentSessionCookie===true?'snake_tournament_session':COOKIE;
  const historyPager=makeMatchHistoryPager();
  const revocationOrigin=logoutAllOrigin(sessionRevocationEnabled,publicOrigin,secureCookies);
  const recoveryOrigin=localRecoveryOrigin(recoveryEnabled,publicOrigin,secureCookies);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=250;
    CREATE TABLE IF NOT EXISTS accounts(
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, verifier TEXT NOT NULL,
      balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND 1000000000),
      equipped TEXT, created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions(
      token_digest TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
    CREATE TABLE IF NOT EXISTS cosmetics(
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, item TEXT NOT NULL,
      PRIMARY KEY(account_id,item)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS match_finals(
      id TEXT PRIMARY KEY, payload TEXT NOT NULL, time INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS match_outbox(
      id TEXT PRIMARY KEY, payload TEXT NOT NULL, recorded_at INTEGER NOT NULL,
      retry_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS match_outbox_due ON match_outbox(retry_at,id);
    CREATE TABLE IF NOT EXISTS ledger(
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, action_key TEXT NOT NULL,
      delta INTEGER NOT NULL, item TEXT, time INTEGER NOT NULL,
      PRIMARY KEY(account_id,action_key)
    ) STRICT;
  `);
  // PRAGMA + ALTER share a write transaction on the old schema so two
  // processes opening the same database cannot race to add the column.
  const accountColumns=()=>new Set(db.prepare('PRAGMA table_info(accounts)').all().map(col=>col.name));
  const existingColumns=accountColumns();
  if(!existingColumns.has('password_kdf')||!existingColumns.has('auth_epoch')){
    db.exec('BEGIN IMMEDIATE');
    try{
      const currentColumns=accountColumns();
      if(!currentColumns.has('password_kdf'))db.exec('ALTER TABLE accounts ADD COLUMN password_kdf TEXT');
      if(!currentColumns.has('auth_epoch'))
        db.exec('ALTER TABLE accounts ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 0 CHECK(auth_epoch BETWEEN 0 AND 9007199254740991)');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(dailyMatchCoinCap!==null&&(!Number.isSafeInteger(dailyMatchCoinCap)||dailyMatchCoinCap<0))
    throw new RangeError('invalid_daily_match_coin_cap');
  if(!progressEnabled&&(adminTokenHash!==null||backupDir!==null))throw Error('admin_requires_sqlite_progress');
  if(progressEnabled)ensureDisplayName(db);
  const hasBans=accountColumns().has('banned_at');
  const notBanned=hasBans?' AND a.banned_at IS NULL':'';
  const awardColumns=()=>new Set(db.prepare('PRAGMA table_info(ledger)').all().map(row=>row.name));
  if(!awardColumns().has('requested_delta')){
    db.exec('BEGIN IMMEDIATE');
    try{
      if(!awardColumns().has('requested_delta'))db.exec('ALTER TABLE ledger ADD COLUMN requested_delta INTEGER');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  const lifecycle=authority?makeMatchLifecycle(db):null;
  const owner=lifecycle?randomUUID():null;
  if(lifecycle)lifecycle.markAbandoned(owner);
  const attentionMatches=lifecycle?db.prepare(`
    SELECT m.*, CASE WHEN m.state='final' THEN EXISTS (
      SELECT 1 FROM match_outbox q
      WHERE q.id=m.match_id AND q.payload=m.finish_payload AND q.attempts>=1
    ) ELSE 0 END AS payout_delayed
    FROM match_lifecycle_members_v1 e JOIN match_lifecycle_v1 m ON m.match_id=e.match_id
    WHERE e.account=? AND (m.state='aborted' OR (m.state='final' AND NOT EXISTS (
      SELECT 1 FROM ledger l WHERE l.account_id=e.account AND l.action_key='match:'||m.match_id
    ))) ORDER BY m.started_at DESC,m.match_id DESC LIMIT 20
  `):null;
  // A standalone legacy award is not itself a settled ordinary match.
  const historyQuery=`SELECT m.id,m.payload,m.time,l.delta FROM ledger l
      JOIN match_finals m ON m.id=substr(l.action_key,7)
      WHERE l.account_id=? AND l.action_key>='match:' AND l.action_key<'match;'
        AND EXISTS(SELECT 1 FROM json_each(m.payload,'$.awards') a
          WHERE json_extract(a.value,'$.userId')=l.account_id)`;
  const historyPosition='AND (m.time,m.id COLLATE BINARY)<(?,?)';
  const historyArena="AND json_extract(m.payload,'$.arena')=?";
  const historyOrder=`ORDER BY m.time DESC,m.id COLLATE BINARY DESC LIMIT ${MATCH_HISTORY_PAGE_SIZE+1}`;
  const stmts = Object.fromEntries(Object.entries({
    queued:'SELECT payload,recorded_at,attempts FROM match_outbox WHERE id=?',
    enqueue:'INSERT INTO match_outbox(id,payload,recorded_at,retry_at) VALUES(?,?,?,?)',
    due:'SELECT id FROM match_outbox WHERE retry_at<=? ORDER BY retry_at,id LIMIT ?',
    retry:'UPDATE match_outbox SET retry_at=?,attempts=attempts+1 WHERE id=?',
    dequeue:'DELETE FROM match_outbox WHERE id=?',
    recentMatches:`SELECT m.payload,m.time,l.delta FROM ledger l
      JOIN match_finals m ON m.id=substr(l.action_key,7)
      WHERE l.account_id=? AND l.action_key>='match:' AND l.action_key<'match;'
      ORDER BY m.time DESC,m.id DESC LIMIT 20`,
    historyFirst:`${historyQuery} ${historyOrder}`,
    historyBefore:`${historyQuery} ${historyPosition} ${historyOrder}`,
    historyArenaFirst:`${historyQuery} ${historyArena} ${historyOrder}`,
    historyArenaBefore:`${historyQuery} ${historyArena} ${historyPosition} ${historyOrder}`,
    matchFinal:'SELECT payload FROM match_finals WHERE id=?',
    saveFinal:'INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)',
    getByName:'SELECT id,salt,verifier,password_kdf,auth_epoch FROM accounts WHERE name_key=?',
    existing:'SELECT id FROM accounts WHERE name_key=?',
    add:'INSERT INTO accounts(name,name_key,salt,verifier,password_kdf,balance,created_at) VALUES(?,?,?,?,?,?,?)',
    tagPassword:'UPDATE accounts SET password_kdf=? WHERE id=? AND password_kdf IS NULL',
    byId:'SELECT id,name,balance,equipped FROM accounts WHERE id=?',
    getSession:`SELECT a.id,a.name FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_digest=? AND s.expires_at>?${notBanned}`,
    getIdentity:`SELECT a.id,c.item AS skin FROM sessions s JOIN accounts a ON a.id=s.account_id
      LEFT JOIN cosmetics c ON c.account_id=a.id AND c.item=a.equipped
      WHERE s.token_digest=? AND s.expires_at>?${notBanned}`,
    putSession:'INSERT INTO sessions(token_digest,account_id,expires_at) VALUES(?,?,?)',
    cleanSessions:'DELETE FROM sessions WHERE expires_at<=?',
    dropSession:'DELETE FROM sessions WHERE token_digest=?',
    dropAccountSessions:'DELETE FROM sessions WHERE account_id=?',
    advanceAuthEpoch:'UPDATE accounts SET auth_epoch=auth_epoch+1 WHERE id=?',
    owned:'SELECT item FROM cosmetics WHERE account_id=? ORDER BY item',
    owns:'SELECT 1 FROM cosmetics WHERE account_id=? AND item=?',
    grant:'INSERT INTO cosmetics(account_id,item) VALUES(?,?)',
    log:'INSERT INTO ledger(account_id,action_key,delta,item,time) VALUES(?,?,?,?,?)',
    logged:'SELECT delta,item FROM ledger WHERE account_id=? AND action_key=?',
    setBalance:'UPDATE accounts SET balance=? WHERE id=?',
    equip:'UPDATE accounts SET equipped=? WHERE id=?',
  }).map(([name, sql])=>[name,db.prepare(sql)]));
  // snake-upgrade-3: leaderboard and progress share the same fair-play rules.
  const leaderboardStmt=progressEnabled?db.prepare('SELECT time,payload FROM match_finals WHERE time>=? AND time<=? ORDER BY time,id'):null;
  const leaderboardNames=progressEnabled?db.prepare("SELECT id,COALESCE(display_name,'Игрок '||id) AS name FROM accounts WHERE banned_at IS NULL"):null;
  const leaderboardPeriods={day:DAY,week:7*DAY,all:null};
  const leaderboardCache=new Map();
  function leaderboard(rawUrl){
    const params=new URL(rawUrl||'/','http://local.invalid').searchParams;
    const period=params.get('period')??'week',arena=params.get('arena');
    if(params.getAll('period').length>1||params.getAll('arena').length>1||
       [...params.keys()].some(key=>key!=='period'&&key!=='arena')||
       !Object.hasOwn(leaderboardPeriods,period)||(arena!==null&&arena!=='night'&&arena!=='ice'))fail(400,'invalid_leaderboard');
    const key=period+':'+(arena??''),t=now(),hit=leaderboardCache.get(key);
    if(hit&&t>=hit.at&&t-hit.at<15_000)return hit.value;
    const span=leaderboardPeriods[period],since=span===null?0:t-span;
    // Count the whole first UTC day and both arenas before displaying a subset.
    // Switching the leaderboard filter cannot make an exhausted win count again.
    const from=Math.floor(since/DAY)*DAY;
    const finals=leaderboardStmt.all(from,t).map(row=>({...JSON.parse(row.payload),time:Number(row.time)}));
    const visible=new Map(leaderboardNames.all().map(row=>[row.id,row.name]));
    const table=[...fairTable(finals,row=>row.time>=since&&(arena===null||row.arena===arena))]
      .filter(([id])=>visible.has(id)).map(([id,stats])=>({id,...stats,name:visible.get(id)}));
    table.sort((a,b)=>b.wins-a.wins||b.best-a.best||b.food-a.food||a.id-b.id);
    const rows=table.slice(0,20).map((r,i)=>({place:i+1,name:r.name,matches:r.matches,wins:r.wins,best:r.best,food:r.food}));
    const value={period,arena,generatedAt:t,rows};
    leaderboardCache.set(key,{at:t,value});
    return value;
  }
  const matchEarnedSince=dailyMatchCoinCap===null?null:db.prepare("SELECT COALESCE(SUM(delta),0) AS earned FROM ledger WHERE account_id=? AND action_key>='match:' AND action_key<'match;' AND time>=? AND time<?");
  const awardEntry=db.prepare('SELECT delta,requested_delta FROM ledger WHERE account_id=? AND action_key=?');
  const saveAward=db.prepare('INSERT INTO ledger(account_id,action_key,delta,item,time,requested_delta) VALUES(?,?,?,NULL,?,?)');
  const bannedAccount=hasBans?db.prepare('SELECT banned_at FROM accounts WHERE id=?'):null;
  const isBanned=id=>bannedAccount?.get(id)?.banned_at!=null;
  function matchCoinsAllowed(id,coins,at){
    if(isBanned(id))return 0;
    if(!matchEarnedSince)return coins;
    const start=Math.floor(at/DAY)*DAY;
    return Math.max(0,Math.min(coins,dailyMatchCoinCap-Number(matchEarnedSince.get(id,start,start+DAY).earned)));
  }
  const txn = fn => {
    db.exec('BEGIN IMMEDIATE');
    try {const value=fn(); db.exec('COMMIT'); return value;}
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
    const progress=progressEnabled?makeProgress({db,now,fail,txn,readJson,reply,requireUser,onRename:()=>leaderboardCache.clear()}):null;
  const clans=clansEnabled===true?makeSqliteClans(db,{now,fail,writeTransaction:txn}):null;
  if(clanScrimmageEnabled===true&&!clans)throw Error('clan_challenges_require_clans');
  const scrimmage=clanScrimmageEnabled===true?makeSqliteClanScrimmage(db,{now,fail,writeTransaction:txn}):null;
  if(clanTeamPlayEnabled===true&&!scrimmage)throw Error('clan_play_requires_challenges');
  const readClanTeamRoster=clanTeamPlayEnabled===true?makeSqliteClanTeamRoster(db,{now}):null;
  if(clanTeamHistoryEnabled===true&&(!readClanTeamRoster||!authority))
   throw Error('clan_team_history_requires_owned_sqlite_authority');
  if(clanCupEnabled===true&&clanTeamHistoryEnabled!==true)throw Error('clan_cup_requires_owned_clan_history');
  const clanCupStore=clanCupEnabled===true?makeSqliteClanCup(db,{now,fail,writeTransaction:txn}):null;
  // The team store creates its authoritative receipt schema first. The hooks
  // become callable only after cup result storage opens, before recovery.
  // This is private service wiring, not a way for clients to bind matches.
  let cupResults,cupConsent,cupWindows;
  if(clanCupPlayEnabled===true&&clanCupConsentEnabled!==true)throw Error('clan_cup_play_requires_consent');
  if(clanCupReplayEnabled===true&&clanCupPlayEnabled!==true)throw Error('clan_cup_replay_requires_play');
  if(clanCupDeadlineEnabled===true&&clanCupReplayEnabled!==true)throw Error('clan_cup_deadline_requires_replay');
  if(clanCupWithdrawEnabled===true&&clanCupDeadlineEnabled!==true)throw Error('clan_cup_withdraw_requires_deadline');
  if(clanCupDraftEnabled===true&&clanCupWithdrawEnabled!==true)throw Error('clan_cup_draft_requires_withdraw');
  const cupReceipts=clanCupStore?{
   attachMatchTx:data=>cupResults.attachMatchTx(data),
   settleMatchTx:data=>cupResults.settleMatchTx(data),
  }:undefined;
  const prepareStartTx=clanCupPlayEnabled===true?({challengeId,teams,cupGame})=>{
   if(cupConsent.isWithdrawn?.(challengeId))return false;
   const currentGame=[1,2,3].find(game=>cupConsent.hasBothTx({game,challengeId}))??null;
   if(cupGame!==currentGame)return false;
   if(!cupGame)return true;
   if(cupWindows&&!cupWindows.mayStart(cupGame))return false;
   return cupResults.bindChallengeTx({game:cupGame,challengeId,teams})!==null;
  }:undefined;
  const clanTeamMatchStore=clanTeamHistoryEnabled===true?
   makeSqliteClanTeamMatchStore(db,{clock:now,writeTransaction:txn,readRoster:readClanTeamRoster,cupReceipts,prepareStartTx}):null;
  if(clanCupStore)cupResults=makeSqliteClanCupResultStore(db,{clock:now,writeTransaction:txn,versionedAttempts:clanCupReplayEnabled});
  clanTeamMatchStore?.recoverAbandoned();
  cupResults?.reconcileTerminal();
  if(clanCupDeadlineEnabled===true)cupWindows=makeSqliteCupRoundWindows(db,{clock:now});
  if(clanCupConsentEnabled===true&&!cupResults)throw Error('clan_cup_consent_requires_cup');
  if(clanCupConsentEnabled===true)cupConsent=makeSqliteClanCupConsentStore(db,{
   clock:now,writeTransaction:txn,eligibilityTx:cupResults.consentEligibilityTx,
   canWriteTx:({game})=>!cupWindows||cupWindows.mayStart(game),withdrawEnabled:clanCupWithdrawEnabled,fail,
  });
  const cupProgress=clanCupPlayEnabled===true?makeSqliteClanCupProgressStore(db,{fail,versionedAttempts:clanCupReplayEnabled,windows:cupWindows}):null;
  const cupDraft=clanCupDraftEnabled===true?makeClanCupChallengeDraft({cup:clanCupStore,progress:cupProgress,scrimmage,fail}):null;
  const readClanPlayRoster=clanCupPlayEnabled===true?accountId=>{
   const roster=readClanTeamRoster(accountId);
   if(roster===null||cupConsent.isWithdrawn?.(roster.challengeId))return null;
   for(const game of [1,2,3]){
    let status;
    try{status=cupConsent.read(()=>accountId,{game,challengeId:roster.challengeId});}
    catch(error){if(error?.status!==409||error.message!=='clan_cup_consent_unavailable')throw error;}
    if(status?.status==='both')return !cupWindows||cupWindows.mayStart(game)?{...roster,cupGame:game}:null;
   }
   return roster;
  }:readClanTeamRoster;
  const maxRateKeys = 4096;
  const authRate = new Map();
  let activeAuth = 0;
  function tryAcquireAuth(){
    if(activeAuth>=5)return null;
    activeAuth++;
    return ()=>{activeAuth--;};
  }
  function limitAuth(req) {
    const t = now();
    const key = req.socket.remoteAddress || 'local';
    for (const [k,v] of authRate) if (v.reset <= t) authRate.delete(k);
    let value = authRate.get(key);
    if (!value) {
      if (authRate.size >= maxRateKeys) fail(429,'try_later');
      value = {count:0, reset:t+60_000};
      authRate.set(key,value);
    }
    if (++value.count > 16 || activeAuth >= 5) fail(429,'try_later');
  }
  function tokenFrom(req) {
    const piece = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(accountCookie+'='));
    const token = piece?.slice(accountCookie.length+1);
    return TOKEN.test(token || '') ? token : null;
  }
  function sessionUser(req) {
    const token = tokenFrom(req);
    return token ? stmts.getSession.get(digest(token),now()) || null : null;
  }
  function roomIdentity(req) {
    const token=tokenFrom(req);
    if(!token)return null;
    const hash=digest(token);
    const joined=stmts.getIdentity.get(hash,now());
    if(!joined)return null;
    return {skin:joined.skin,rewardSeat:()=>stmts.getSession.get(hash,now())?.id===joined.id?joined.id:null};
  }
  function matchSeat(req){return roomIdentity(req)?.rewardSeat??null;}
  function requireUser(req) {
    const user = sessionUser(req);
    if (!user) fail(401,'login_required');
    return user;
  }
  function recentMatch(id,{payload,time,delta}) {
    const {arena,cause,ranking,awards}=JSON.parse(payload);
    const seat=awards.find(a=>a.userId===id)?.seat;
    const place=seat==null?null:ranking.find(r=>r.id===seat);
    return {time,arena,cause,players:ranking.length,coins:delta,rank:place?.rank??null,score:place?.score??null};
  }
  function history(id,rawUrl) {
    let request;
    try{request=historyPager.read(rawUrl,id);}
    catch(error){
      if(error instanceof Error&&error.message==='invalid_history_cursor')fail(400,'invalid_history_cursor');
      throw error;
    }
    const {arena,before}=request;
    const rows=arena===null?(before?stmts.historyBefore.all(id,before.time,before.id):stmts.historyFirst.all(id)):
      (before?stmts.historyArenaBefore.all(id,arena,before.time,before.id):stmts.historyArenaFirst.all(id,arena));
    return historyPager.page(id,rows.map(row=>({position:{time:row.time,id:row.id},match:recentMatch(id,row)})),arena);
  }
  function profile(id) {
    const row = stmts.byId.get(id);
    const recentMatches=stmts.recentMatches.all(id).map(row=>recentMatch(id,row));
    const attention=attentionMatches?.all(id)??[];
    const delayed=new Set(attention.filter(row=>row.payout_delayed===1).map(row=>row.match_id));
    const pendingMatches=attention.length?recoverTimedMatches(id,attention)
      .map(({id:matchId,arena,startedAt,state,reason,score,rank,players})=>({
        arena,startedAt,state,reason,score,rank,players,
        ...(delayed.has(matchId)?{payoutDelayed:true}:{})
      })):[];
    return {...row, inventory:stmts.owned.all(id).map(v=>v.item),recentMatches,
      ...(pendingMatches.length?{pendingMatches}:{})};
  }
  function newSession(req,id) {
    const t=now();
    const old=tokenFrom(req);
    const token=issueToken();
    stmts.cleanSessions.run(t);
    if (old) stmts.dropSession.run(digest(old));
    stmts.putSession.run(digest(token),id,t+7*DAY);
    return token;
  }
  function cookie(token) {
    return `${accountCookie}=${token || ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? 7*DAY/1000 : 0}${secureCookies ? '; Secure' : ''}`;
  }
  const recoveryHttp=recoveryOrigin?makeRecoveryHttp({
    service:makeRecoveryService(makeSQLiteRecoveryRepository(db,{now}),{tryAcquire:tryAcquireAuth}),
    configured:recoveryOrigin,secureCookies,now,fail,reply,readBody:readJson,requireUser,sessionUser,tokenFrom,
    sessionDigest:digest,limitIssue:limitAuth,
  }):null;
  const loadExportCredential=accountExportEnabled?db.prepare(`SELECT a.id,a.salt,a.verifier,a.password_kdf,a.auth_epoch,
      s.expires_at,s.token_digest AS session_digest
    FROM sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_digest=? AND s.expires_at>?`):null;
  const exportHttp=accountExportEnabled?makeAccountExportLocalHttp({
    enabled:true,origin:publicOrigin,secureCookies,now,readBody:readJson,fail,reply,requireUser,profile,limitAuth,tryAcquireAuth,
    loadCredential(req){
      const token=tokenFrom(req);
      return token?loadExportCredential.get(digest(token),now())??null:null;
    },
  }):null;
  async function auth(req,res,isNew) {
    limitAuth(req);
    const data=await readJson(req);
    const name=username(data.username);
    if (!name || !(isNew?validRegistrationPassword(data.password):validLoginPassword(data.password))) fail(400,'invalid_credentials_format');
    const release=tryAcquireAuth();
    if(!release)fail(429,'try_later');
    const key=name.toLowerCase();
    let credential,prior;
    try {
      prior=isNew ? null : stmts.getByName.get(key);
      if(isNew)credential=await makePasswordRecord(data.password);
      else if(!await verifyPasswordRecord(data.password,prior))fail(401,'invalid_credentials');
    }finally{release();}
    let id,token;
    if(isNew){
      ({id,token}=txn(()=>{
        if(stmts.existing.get(key))fail(409,'username_unavailable');
        const id=Number(stmts.add.run(name,key,credential.salt,credential.verifier,credential.password_kdf,economy.starterBalance,now()).lastInsertRowid);
        stmts.log.run(id,'starter',economy.starterBalance,null,now());
        return {id,token:newSession(req,id)};
      }));
    }else{
      id=prior.id;
      token=txn(()=>{
        const current=stmts.getByName.get(key);
        if(!sameVerifiedPassword(prior,current)||prior.auth_epoch!==current.auth_epoch||isBanned(id))fail(401,'invalid_credentials');
        // Same KDF and output: only tag the verified record. Do not change
        // salt/hash or break application rollback while the factor stays fixed.
        if(current.password_kdf===null)stmts.tagPassword.run(PASSWORD_KDF,id);
        return newSession(req,id);
      });
    }
    reply(res,isNew?201:200,profile(id),{'Set-Cookie':cookie(token)});
  }
  function applyMatchAward({userId,matchId,coins}) {
    if (!Number.isSafeInteger(userId) || userId < 1 || typeof matchId !== 'string' || !PURCHASE_ID.test(matchId) ||
        !Number.isSafeInteger(coins) || coins < 1 || coins > 500) throw new RangeError('invalid_match_award');
    const user=stmts.byId.get(userId);
    if (!user) throw new RangeError('unknown_account');
    const key='match:'+matchId;
    const previous=awardEntry.get(userId,key);
    if(previous){
      if((previous.requested_delta??previous.delta)!==coins)throw new RangeError('award_conflict');
      return {applied:false,balance:user.balance};
    }
    const at=now(),granted=matchCoinsAllowed(userId,coins,at);
    const balance=user.balance+granted;
    if(balance>LIMIT)throw new RangeError('balance_limit');
    saveAward.run(userId,key,granted,at,coins);
    stmts.setBalance.run(balance,userId);
    return { applied:true, balance };
  }
  function awardMatch(award) {
    return txn(()=>applyMatchAward(award));
  }
  function sameFinal(previous,payload){
    if(previous&&previous.payload!==payload)throw new RangeError('match_final_conflict');
  }
  function saveOutcome(matchId,payload,at){
    const previous=stmts.matchFinal.get(matchId);
    sameFinal(previous,payload);
    if(previous)return {applied:false};
    stmts.saveFinal.run(matchId,payload,at);
    for(const award of JSON.parse(payload).awards)applyMatchAward({...award,matchId});
    return {applied:true};
  }
  function enqueuePayload(matchId,payload){
    const previous=stmts.matchFinal.get(matchId)??stmts.queued.get(matchId);
    sameFinal(previous,payload);
    if(previous)return {queued:false};
    const at=now();
    stmts.enqueue.run(matchId,payload,at,at);
    return {queued:true};
  }
  function enqueueMatch(match){
    const {matchId}=match,payload=canonicalFinal(match);
    return txn(()=>enqueuePayload(matchId,payload));
  }
  function beginTimedMatch(descriptor){
    const saved=lifecycle.start({...descriptor,owner,policy:'sqlite-legacy-fixed10-v1'},now());
    if(!saved.inserted||saved.state!=='started')throw new RangeError('start_conflict');
  }
  function abortTimedStart(matchId){
    return lifecycle.abortRoster(matchId,owner);
  }
  function commitTimedFinal(match){
    const id=match.matchId,canonical=canonicalFinal(match);
    const record=lifecycle.read(id);
    if(!record||record.owner!==owner)throw new RangeError('authority_lost');
    const start=JSON.parse(record.start_payload);
    const rows=JSON.parse(canonical);
    const participants=new Set(start.roster.map(x=>x.seat));
    const expectedAwards=new Map(start.roster.filter(x=>x.account!==null).map(x=>[x.seat,x.account]));
    if(start.arena!==rows.arena||rows.ranking.length!==participants.size||
      rows.ranking.some(x=>!participants.delete(x.id))||
      rows.awards.length!==expectedAwards.size||
      rows.awards.some(x=>expectedAwards.get(x.seat)!==x.userId||x.coins!==10))throw new RangeError('final_roster_conflict');
    return lifecycle.final({id,owner,canonical},()=>enqueuePayload(id,canonical));
  }
  function recoverTimedMatches(account,rows=lifecycle.recentByAccount(account)){
    return rows.map(row=>{
      const initial=JSON.parse(row.start_payload);
      const seat=initial.roster.find(p=>p.account===account).seat;
      const final=row.finish_payload?JSON.parse(row.finish_payload):null;
      const own=final?.ranking.find(p=>p.id===seat);
      const award=final?stmts.logged.get(account,'match:'+row.match_id):null;
      return {id:row.match_id,arena:initial.arena,startedAt:row.started_at,round:initial.round,state:row.state,
        ...(row.abort_reason?{reason:row.abort_reason}:{}),
        ...(own?{score:own.score,rank:own.rank,players:final.ranking.length,cause:final.cause}:{}),
        payout:award?{state:'applied',coins:award.delta}:final?{state:'queued'}:{state:'none'}};
    });
  }
  function settleMatch(match){
    const {matchId}=match,payload=canonicalFinal(match);
    return txn(()=>{
      const queued=stmts.queued.get(matchId);
      sameFinal(queued,payload);
      const result=saveOutcome(matchId,payload,queued?.recorded_at??now());
      if(queued)stmts.dequeue.run(matchId);
      return result;
    });
  }
  function drainMatchOutbox(limit=12){
    let delivered=0;
    for(const {id} of stmts.due.all(now(),limit)){
      try{
        delivered+=txn(()=>{
          const pending=stmts.queued.get(id);
          if(!pending)return 0;
          saveOutcome(id,pending.payload,pending.recorded_at);
          stmts.dequeue.run(id);
          return 1;
        });
      }catch(error){
        const pending=stmts.queued.get(id);
        if(!pending)continue;
        if(!pending.attempts)onError(error);
        const wait=Math.min(60_000,1000*2**Math.min(6,pending.attempts));
        stmts.retry.run(now()+wait,id);
      }
    }
    return delivered;
  }
  function buy(id,data) {
    const {itemId:item,requestId:key}=data;
    const entry=CATALOG.find(v=>v.id===item);
    if (!entry || typeof key!=='string' || !PURCHASE_ID.test(key)) fail(400,'invalid_purchase');
    const expectedPrice=purchaseExpectations(data,id,fail);
    return txn(()=>{
      const actionKey='purchase:'+key;
      const previous=stmts.logged.get(id,actionKey);
      const priceError=purchasePriceError(expectedPrice,entry,previous);
      if(priceError)fail(409,priceError);
      if(previous)return {...profile(id),applied:false};
      if (stmts.owns.get(id,item)) fail(409,'already_owned');
      const balance=stmts.byId.get(id).balance;
      if (balance<entry.price) fail(409,'insufficient_coins');
      stmts.grant.run(id,item);
      stmts.log.run(id,actionKey,-entry.price,item,now());
      stmts.setBalance.run(balance-entry.price,id);
      return {...profile(id),applied:true};
    });
  }
  async function handle(req,res) {
    const path=(req.url || '').split('?',1)[0];
    if (!path.startsWith('/api/account/')) return false;
    try {
      if(recoveryHttp&&path.startsWith('/api/account/recovery/')&&await recoveryHttp(req,res,path))return true;
      if(exportHttp&&(path===ACCOUNT_EXPORT_LOCAL_PATH||path===ACCOUNT_EXPORT_LOCAL_CSRF_PATH)&&await exportHttp(req,res,path))return true;
      const method=req.method;
      if (method==='POST') {
        // Browser mutations must be same-origin. For reverse proxy deployments set publicOrigin.
        const origin=req.headers.origin;
        const expected=publicOrigin || `${secureCookies?'https':'http'}://${req.headers.host}`;
        if ((origin && origin!==expected) || req.headers['sec-fetch-site']==='cross-site') fail(403,'origin_rejected');
      }
      const scrimmageAction=scrimmage&&clanScrimmageRoute(path,method);
      const clanAction=scrimmageAction||(clans&&clanRoute(path,method));
      if(clanAction){
        const service=scrimmageAction?scrimmage:clans, keys=scrimmageAction?clanScrimmageRequestKeys:clanRequestKeys;
        const write=clanAction!=='view';
        if(!clanOriginAllowed(req,{publicOrigin,secureCookies,write}))fail(403,'origin_rejected');
        if(req.url!==path)fail(400,'invalid_request');
        const expected=req.headers['x-snake-account-id'];
        let selectedAccount;
        const identify=()=>{
          const id=requireUser(req).id;
          if((write||expected!==undefined)&&expected!==String(id))fail(409,'clan_account_changed');
          selectedAccount=id;
          return id;
        };
        if(!write){
          const output=service.read(identify);
          reply(res,200,output,{'X-Snake-Account-Id':String(selectedAccount)});
        }else{
          identify();
          const body=await readJson(req,keys[clanAction]);
          const output=service.mutate(clanAction,identify,body);
          reply(res,clanAction==='create'?201:200,output,{'X-Snake-Account-Id':String(selectedAccount)});
        }
      }
      else if (method==='POST' && path==='/api/account/register') await auth(req,res,true);
      else if (method==='POST' && path==='/api/account/login') await auth(req,res,false);
      else if (method==='POST' && path==='/api/account/logout') {
        await readJson(req);
        const t=tokenFrom(req);
        if(t) stmts.dropSession.run(digest(t));
        reply(res,200,{ok:true},{'Set-Cookie':cookie(null)});
      }
      else if(revocationOrigin&&method==='GET'&&path==='/api/account/session-csrf'){
        checkLogoutAllOrigin(req,revocationOrigin,false,fail);
        requireUser(req);
        reply(res,200,{csrfToken:logoutAllCsrf(tokenFrom(req))});
      }
      else if(revocationOrigin&&method==='POST'&&path==='/api/account/logout-all'){
        checkLogoutAllOrigin(req,revocationOrigin,true,fail);
        requireUser(req);
        checkLogoutAllCsrf(req,tokenFrom(req),fail);
        if(Object.keys(await readJson(req)).length)fail(400,'invalid_request');
        txn(()=>{
          const {id}=requireUser(req); // Recheck after body and write-lock acquisition.
          stmts.advanceAuthEpoch.run(id);
          stmts.dropAccountSessions.run(id);
        });
        reply(res,200,{ok:true},{'Set-Cookie':cookie(null)});
      }
      else if (method==='GET' && path==='/api/account/me') {
        const user=profile(requireUser(req).id);
        const withDisplay=progress&&req.headers['x-snake-profile-display-name']==='1';
        reply(res,200,withDisplay?{...user,displayName:progress.displayName(user.id)}:user);
      }
      else if (method==='GET' && path==='/api/account/history') {
        const {id}=requireUser(req);
        reply(res,200,history(id,req.url),{'X-Snake-Account-Id':String(id)});
      }
      else if (method==='GET' && path==='/api/account/matches' && lifecycle) reply(res,200,{matches:recoverTimedMatches(requireUser(req).id)});
      else if (leaderboardStmt&&method==='GET' && path==='/api/account/leaderboard') reply(res,200,leaderboard(req.url));
      else if (progress?.owns(path)) await progress.handle(req,res,path,method);
      else if (admin?.owns(path)) await admin.handle(req,res,path,method);
      else if (method==='GET' && path==='/api/account/catalog') reply(res,200,{items:CATALOG});
      else if (method==='POST' && path==='/api/account/buy') {
        requireUser(req);
        const data=await readJson(req), {id}=requireUser(req);
        reply(res,200,buy(id,data));
      }
      else if (method==='POST' && path==='/api/account/equip') {
        requireUser(req);
        const data=await readJson(req), {id}=requireUser(req);
        if (data.itemId!==null && (typeof data.itemId!=='string' || !stmts.owns.get(id,data.itemId))) fail(409,'not_owned');
        stmts.equip.run(data.itemId,id);
        reply(res,200,profile(id));
      }
      else fail(404,'route_not_found');
    } catch (error) {
      if (error instanceof HttpError) reply(res,error.status,{error:error.message});
      else {
        const isAuth=path==='/api/account/register'||path==='/api/account/login'||
          path==='/api/account/logout-all'||path==='/api/account/session-csrf'||path.startsWith('/api/account/recovery/')||
          path===ACCOUNT_EXPORT_LOCAL_PATH||path===ACCOUNT_EXPORT_LOCAL_CSRF_PATH;
        onError(isAuth?new Error('account_auth_failed'):error);
        reply(res,500,{error:'internal_error'});
      }
    }
    return true;
  }
  const admin=adminTokenHash||backupDir?makeAdmin({db,now,fail,txn,readJson,reply,tokenHash:adminTokenHash,backupDir,onError,onPublicChange:()=>leaderboardCache.clear()}):null;
  return {handle,sessionUser,matchSeat,roomIdentity,awardMatch,settleMatch,enqueueMatch,drainMatchOutbox,
    ...(readClanTeamRoster?{readClanTeamRoster,readClanPlayRoster}:{}),
    ...(clanTeamMatchStore?{clanTeamMatchStore}:{}),
    ...(clanCupStore?{clanCupStore}:{}),
    ...(cupConsent?{cupConsent:cupWindows?{
      consent:cupConsent.consent,withdraw:cupConsent.withdraw,
      read(identify,ref){
       const status=cupConsent.read(identify,ref);
       if(!cupWindows.mayStart(status.game))fail(409,'clan_cup_consent_unavailable');
       return status;
      },
    }:cupConsent}:{}),
    ...(cupProgress?{cupProgress}:{}),
    ...(cupDraft?{cupDraft}:{}),
    ...(lifecycle?{beginTimedMatch,abortTimedStart,commitTimedFinal}:{}),
    close:()=>{
      const finish=()=>{try{db.close();}finally{authority?.close();}};
      const pending=admin?.close();
      return pending?pending.then(finish,finish):finish();
    }};
}
