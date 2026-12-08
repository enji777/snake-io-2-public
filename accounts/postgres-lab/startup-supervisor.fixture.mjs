import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {openDurablePostgresServer} from './durable-server.mjs';

const deadline=Symbol('deadline');
const path=fileURLToPath(import.meta.url);
const fixtureKeys=new Set(['host','port','user','password','database','max','statement_timeout','connectionTimeoutMillis']);
const loopback=config=>{
 if(config?.host!=='127.0.0.1'||!Number.isInteger(config.port)||config.port<1||config.port>65535||
    Object.keys(config).some(key=>!fixtureKeys.has(key)))
  throw TypeError('loopback_pg_fixture_required');
};
function within(promise,ms){
 const timer=new AbortController();
 return Promise.race([promise,delay(ms,deadline,{signal:timer.signal})]).finally(()=>timer.abort());
}

// Test-only parent supervisor. Owns this local child PID and never releases
// database locks, starts a replacement or signals outside of the child it owns.
export async function assertFailedStartupProcess(config,{
 authorityStartupTimeoutMs=350,readinessMs=5000,disposalGraceMs=250
}={}){
 loopback(config);
 const child=spawn(process.execPath,[path,String(authorityStartupTimeoutMs)],{
  env:{...process.env,SNAKE_SYNTH_DB:JSON.stringify(config)},stdio:['ignore','pipe','pipe']
 });
 const closed=once(child,'close');
 void closed.catch(()=>{});
 let stdout='';
 let announce;
 const report=new Promise(resolve=>{announce=resolve;});
 child.stdout.setEncoding('utf8');
 child.stdout.on('data',data=>{
  stdout+=data;
  const message=/^STARTUP_FAILED ([a-z_]+) ([a-z_]+)$/m.exec(stdout);
  if(message)announce({error:message[1],phase:message[2],seenAt:performance.now()});
  if(/^PORT /m.test(stdout))announce(null);
 });
 // Drain diagnostics, but never collect raw database error text or secrets.
 child.stderr.resume();
 try{
  const failure=await within(Promise.race([report,closed.then(()=>null)]),readinessMs);
  if(failure===deadline)throw Error('fixture_startup_report_timeout');
  if(!failure)throw Error('fixture_did_not_report_failed_startup');
  let disposition=await within(closed,disposalGraceMs);
  const forced=disposition===deadline;
  if(forced){
   child.kill('SIGKILL');
   disposition=await within(closed,2000);
   if(disposition===deadline)throw Error('fixture_child_disposal_unconfirmed');
  }
  const [code,signal]=disposition;
  return {error:failure.error,phase:failure.phase,forced,code,signal,
   disposalMs:performance.now()-failure.seenAt,opened:/^PORT /m.test(stdout)};
 }finally{
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGKILL');
   await within(closed,2000);
  }
 }
}

async function worker(){
 const config=JSON.parse(process.env.SNAKE_SYNTH_DB);
 loopback(config);
 const pool=new Pool(config);
 try{
  const app=await openDurablePostgresServer(pool,{
   accountsOptions:{authorityStartupTimeoutMs:Number(process.argv[2])},
   onAuthorityLost:()=>{process.exit(2);}
  });
  // This fixture is launched only expecting startup to fail. If it does
  // open, report the regression and let the parent fail and reap this PID.
  app.listen(0,'127.0.0.1',()=>process.stdout.write('PORT '+app.address().port+'\n'));
 }catch(cause){
  const safe=new Set(['authority_startup_timeout','match_authority_in_use']);
  const error=safe.has(cause.message)?cause.message:'unexpected_startup_error';
  const phase=cause.phase==='connect'||cause.phase==='claim'?cause.phase:'none';
  process.stdout.write('STARTUP_FAILED '+error+' '+phase+'\n');
  // Give graceful driver's disposal a chance but don't claim it is bounded:
  // a blackholed native handshake keeps pool.end() from finishing.
  await pool.end();
  process.exitCode=2;
 }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await worker();
