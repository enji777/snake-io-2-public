// Админка: статистика, поиск игроков, сброс имени, блокировка, резервные копии.
// Выключена, пока не задан SHA-256 админ-токена (SNAKE_ADMIN_TOKEN_SHA256): тогда все пути отвечают 404.
// Токен передаётся заголовком Authorization: Bearer <токен>, сравнивается по хешу за постоянное время.
import {createHash,timingSafeEqual,randomUUID} from 'node:crypto';
import {backup} from 'node:sqlite';
import {mkdirSync,readdirSync,unlinkSync,lstatSync,mkdtempSync,renameSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {normalizeName} from '../online/nick-filter.mjs';

const DAY=86_400_000;
const PREFIX='/api/account/admin/';
const BACKUP_NAME=/^snake-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9-]{36}\.sqlite$/;
const PATHS=new Set(['stats','accounts','rename','ban','backup'].map(p=>PREFIX+p));

export const adminTokenDigest=token=>createHash('sha256').update(String(token)).digest('hex');

export function makeAdmin({db,now=Date.now,fail,txn,readJson,reply,tokenHash=null,backupDir=null,keepBackups=48,onError=()=>{},onPublicChange=()=>{}}){
  if(tokenHash!=null&&!(typeof tokenHash==='string'&&/^[a-f0-9]{64}$/.test(tokenHash)))throw Error('invalid_admin_token_hash');
  if(!Number.isSafeInteger(keepBackups)||keepBackups<1)throw Error('invalid_backup_retention');
  const expected=tokenHash?Buffer.from(tokenHash,'hex'):null;
  db.exec(`CREATE TABLE IF NOT EXISTS admin_log(
    time INTEGER NOT NULL, action TEXT NOT NULL, account_id INTEGER, detail TEXT
  ) STRICT`);

  const q=Object.fromEntries(Object.entries({
    accounts:'SELECT COUNT(*) AS n,SUM(created_at>=?) AS d1,SUM(created_at>=?) AS d7,SUM(banned_at IS NOT NULL) AS banned FROM accounts',
    finals:'SELECT COUNT(*) AS n,SUM(time>=?) AS today,SUM(time>=?) AS d7 FROM match_finals',
    players:"SELECT COUNT(DISTINCT json_extract(aw.value,'$.userId')) AS n FROM match_finals m, json_each(m.payload,'$.awards') aw WHERE m.time>=? AND m.time<?",
    newAccounts:'SELECT COUNT(*) AS n FROM accounts WHERE created_at>=? AND created_at<?',
    matchesIn:'SELECT COUNT(*) AS n FROM match_finals WHERE time>=? AND time<?',
    cohort:"SELECT COUNT(*) AS n,SUM(EXISTS(SELECT 1 FROM match_finals m, json_each(m.payload,'$.awards') aw WHERE json_extract(aw.value,'$.userId')=a.id AND m.time>=? AND m.time<?)) AS back FROM accounts a WHERE a.created_at>=? AND a.created_at<?",
    everPlayed:"SELECT COUNT(DISTINCT json_extract(aw.value,'$.userId')) AS n FROM match_finals m, json_each(m.payload,'$.awards') aw",
    twoDays:"SELECT COUNT(*) AS n FROM (SELECT json_extract(aw.value,'$.userId') AS u,COUNT(DISTINCT m.time/86400000) AS d FROM match_finals m, json_each(m.payload,'$.awards') aw GROUP BY u HAVING d>=2)",
    coins:`SELECT CASE WHEN action_key LIKE 'match:%' THEN 'matches' WHEN action_key LIKE 'daily:%' THEN 'daily'
      WHEN action_key LIKE 'quest:%' THEN 'quests' WHEN action_key LIKE 'purchase:%' THEN 'purchases'
      WHEN action_key='starter' THEN 'starter' ELSE 'other' END AS kind,SUM(delta) AS total,COUNT(*) AS n
      FROM ledger WHERE time>=? GROUP BY kind`,
    search:`SELECT id,name,display_name,balance,created_at,banned_at FROM accounts
      WHERE (?='' OR instr(name_key,?)>0 OR instr(COALESCE(display_key,''),?)>0 OR CAST(id AS TEXT)=?)
      ORDER BY id DESC LIMIT 25`,
    exists:'SELECT id FROM accounts WHERE id=?',
    clearName:'UPDATE accounts SET display_name=NULL,display_key=NULL WHERE id=?',
    setBan:'UPDATE accounts SET banned_at=?,auth_epoch=auth_epoch+1 WHERE id=?',
    dropSessions:'DELETE FROM sessions WHERE account_id=?',
    log:'INSERT INTO admin_log(time,action,account_id,detail) VALUES(?,?,?,?)',
    recentLog:'SELECT time,action,account_id,detail FROM admin_log ORDER BY time DESC,rowid DESC LIMIT 20',
  }).map(([name,sql])=>[name,db.prepare(sql)]));

  let failures={at:0,n:0};
  function authorize(req){
    if(!expected)fail(404,'route_not_found');
    const t=now();
    if(t<failures.at||t-failures.at>=60_000)failures={at:t,n:0};
    const m=/^Bearer (\S{16,200})$/.exec(req.headers.authorization??'');
    const ok=m&&timingSafeEqual(createHash('sha256').update(m[1]).digest(),expected);
    if(ok)return;
    // Throttle bad requests without locking out the legitimate operator.
    if(failures.n>=10)fail(429,'try_later');
    if(req.headers.authorization!==undefined)failures.n++;
    fail(401,'admin_required');
  }

  const num=v=>Number(v??0);
  function stats(){
    const t=now(),today=Math.floor(t/DAY)*DAY;
    const a=q.accounts.get(t-DAY,t-7*DAY),f=q.finals.get(today,t-7*DAY);
    const series=[];
    for(let i=13;i>=0;i--){
      const from=today-i*DAY,to=from+DAY;
      series.push({day:new Date(from).toISOString().slice(0,10),newAccounts:num(q.newAccounts.get(from,to).n),
        matches:num(q.matchesIn.get(from,to).n),players:num(q.players.get(from,to).n)});
    }
    const cohort=q.cohort.get(today,today+DAY,today-DAY,today);
    return {
      generatedAt:t,
      accounts:{total:num(a.n),last24h:num(a.d1),last7d:num(a.d7),banned:num(a.banned)},
      matches:{total:num(f.n),today:num(f.today),last7d:num(f.d7)},
      players:{today:num(q.players.get(today,today+DAY).n),last7d:num(q.players.get(t-7*DAY,t+1).n)},
      funnel:{registered:num(a.n),playedOnce:num(q.everPlayed.get().n),playedTwoDays:num(q.twoDays.get().n)},
      retentionD1:{cohort:num(cohort.n),returned:num(cohort.back)},
      coinsToday:Object.fromEntries(q.coins.all(today).map(r=>[r.kind,{total:num(r.total),count:num(r.n)}])),
      series,
      log:q.recentLog.all().map(r=>({time:num(r.time),action:r.action,accountId:r.account_id,detail:r.detail})),
    };
  }

  function search(raw){
    const text=String(raw??'').trim().slice(0,40),lower=text.toLowerCase();
    const display=normalizeName(text)||'\u0000';
    return q.search.all(lower,lower,text?display:'',text).map(r=>({id:num(r.id),login:r.name,displayName:r.display_name,
      balance:num(r.balance),createdAt:num(r.created_at),banned:r.banned_at!=null}));
  }

  function accountId(data){
    const id=data?.accountId;
    if(!Number.isSafeInteger(id)||id<1)fail(400,'invalid_request');
    if(!q.exists.get(id))fail(404,'account_not_found');
    return id;
  }

  let backupRunning=null;
  async function backupNow(){
    if(!backupDir)fail(409,'backup_not_configured');
    if(backupRunning)return backupRunning;
    backupRunning=(async()=>{
      mkdirSync(backupDir,{recursive:true,mode:0o700});
      const dir=lstatSync(backupDir);
      if(!dir.isDirectory()||dir.isSymbolicLink())throw Error('backup_directory_invalid');
      const name='snake-'+new Date(now()).toISOString().replace(/[:.]/g,'-')+'-'+randomUUID()+'.sqlite';
      const scratch=mkdtempSync(join(backupDir,'.snake-copy-')),temp=join(scratch,'copy.sqlite');
      let pages;
      try{
        pages=await backup(db,temp);
        chmodSync(temp,0o600);
        renameSync(temp,join(backupDir,name));
      }finally{rmSync(scratch,{recursive:true,force:true});}
      const files=readdirSync(backupDir,{withFileTypes:true}).filter(e=>e.isFile()&&BACKUP_NAME.test(e.name))
        .map(e=>e.name).sort();
      const others=files.filter(file=>file!==name);
      for(const old of others.slice(0,Math.max(0,files.length-keepBackups)))unlinkSync(join(backupDir,old));
      q.log.run(now(),'backup',null,name);
      return {file:name,pages,kept:Math.min(files.length,keepBackups)};
    })().finally(()=>{backupRunning=null;});
    return backupRunning;
  }
  const timer=backupDir?setInterval(()=>{backupNow().catch(onError);},3_600_000):null;
  timer?.unref();

  async function handle(req,res,path,method){
    authorize(req);
    if(method==='GET'&&path===PREFIX+'stats')return reply(res,200,stats());
    if(method==='GET'&&path===PREFIX+'accounts')
      return reply(res,200,{accounts:search(new URL(req.url,'http://local.invalid').searchParams.get('q'))});
    if(method!=='POST')fail(405,'method_not_allowed');
    const data=await readJson(req);
    if(path===PREFIX+'rename'){
      if(Object.keys(data).length!==1)fail(400,'invalid_request');
      const id=accountId(data);
      txn(()=>{q.clearName.run(id);q.log.run(now(),'rename',id,null);});
      onPublicChange();
      return reply(res,200,{ok:true});
    }
    if(path===PREFIX+'ban'){
      if(Object.keys(data).length!==2||typeof data.banned!=='boolean')fail(400,'invalid_request');
      const id=accountId(data);
      txn(()=>{
        q.setBan.run(data.banned?now():null,id);
        if(data.banned){q.dropSessions.run(id);q.clearName.run(id);}
        q.log.run(now(),data.banned?'ban':'unban',id,null);
      });
      onPublicChange();
      return reply(res,200,{ok:true});
    }
    if(path===PREFIX+'backup'){
      if(Object.keys(data).length)fail(400,'invalid_request');
      return reply(res,200,await backupNow());
    }
    fail(404,'route_not_found');
  }

  return {owns:path=>PATHS.has(path),handle,backupNow,close:()=>{if(timer)clearInterval(timer);return backupRunning;}};
}
