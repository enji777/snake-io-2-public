// Separate public SQLite beta; no staging access gate or forwarded-IP trust.
import {pathToFileURL} from 'node:url';
import {makeUnifiedServer} from '../server.mjs';
import {assertTemporaryRenderStorage} from '../staging/render.mjs';

export function makePublicBeta({publicOrigin,secure=true,dbPath,quickBotFillMs=15000,dailyMatchCoinCap=150,adminTokenHash=null,backupDir=null,gameplayV2=true,roundOptions}={}){
  if(!Number.isSafeInteger(quickBotFillMs)||quickBotFillMs<0)throw RangeError('invalid_quick_bot_fill_ms');
  const persistent=typeof dbPath==='string'&&dbPath!==''&&dbPath!==':memory:';
  if(backupDir&&!persistent)throw Error('backups_require_persistent_sqlite');
  // Never treat arbitrary browser headers as a trusted client address.
  return makeUnifiedServer({maxRooms:24,maxPlayers:8,dbPath:persistent?dbPath:':memory:',
    secureCookies:secure,temporaryAccounts:!persistent,publicBeta:true,publicOrigin,roundOptions,quickBotFillMs,dailyMatchCoinCap,adminTokenHash,backupDir,gameplayV2:gameplayV2===true});
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assertTemporaryRenderStorage(process.env);
  process.umask(0o077);
  const fill=process.env.SNAKE_QUICK_BOT_FILL_MS,cap=process.env.SNAKE_DAILY_MATCH_COINS;
  const server=makePublicBeta({
    publicOrigin:process.env.SNAKE_PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL,
    dbPath:process.env.SNAKE_ACCOUNTS_DB,
    quickBotFillMs:fill===undefined||fill===''?15000:Number(fill),
    dailyMatchCoinCap:cap==='off'?null:cap===undefined||cap===''?150:Number(cap),
    adminTokenHash:process.env.SNAKE_ADMIN_TOKEN_SHA256?.trim().toLowerCase()||null,
    backupDir:process.env.SNAKE_BACKUP_DIR||null,
    gameplayV2:process.env.SNAKE_GAMEPLAY_V2!=='0'
  });
  server.listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('Змейка.io beta, порт '+server.address().port));
  for(const s of ['SIGINT','SIGTERM'])process.once(s,()=>server.stop());
}
