import {pathToFileURL} from 'node:url';
import {makeUnifiedServer} from '../server.mjs';
import {makeStagingGate} from './gate.mjs';

export {digest} from './gate.mjs';
export function makeStaging({codeHash,secure=true,now=Date.now,publicOrigin,roundOptions,wideTraining=false}={}){
  const gate=makeStagingGate({codeHash,secure,now,wideTraining});
  return makeUnifiedServer({maxRooms:12,maxPlayers:8,dbPath:':memory:',secureCookies:secure,
    temporaryAccounts:true,publicOrigin,roundOptions,...gate});
}
// This launcher is explicitly temporary. A PostgreSQL configuration
// mistake must fail startup, not admit test players into an empty wallet.
export function assertTemporaryRenderStorage(env){
  if(env.SNAKE_ACCOUNT_STORAGE!==undefined&&env.SNAKE_ACCOUNT_STORAGE!=='temporary-sqlite'||
     typeof env.DATABASE_URL==='string'&&env.DATABASE_URL.trim()!=='')
    throw Error('render_temporary_entrypoint_postgres_not_supported');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assertTemporaryRenderStorage(process.env);
  const server=makeStaging({codeHash:process.env.STAGING_CODE_SHA256,publicOrigin:process.env.RENDER_EXTERNAL_URL,
    wideTraining:process.env.STAGING_WIDE_TRAINING==='1'});
  server.listen(Number(process.env.PORT||10000),'0.0.0.0');
  for(const s of ['SIGINT','SIGTERM'])process.once(s,()=>server.stop());
}
