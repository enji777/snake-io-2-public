import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {makeUnifiedServer} from '../../server.mjs';
import {makePostgresAccounts} from './postgres-accounts.mjs';

// Disposable, synthetic environment only; does not accept a DATABASE_URL.
const testPort=createServer().listen(0,'127.0.0.1');
await once(testPort,'listening');
const dbPort=testPort.address().port;
await new Promise(r=>testPort.close(r));
const directory=await mkdtemp(join(tmpdir(),'snake-pg-preview-'));
const password=randomBytes(24).toString('hex'),ownerPassword=randomBytes(24).toString('hex');
const pg=new EmbeddedPostgres({
 databaseDir:join(directory,'db'),user:'snakeqa',password:ownerPassword,port:dbPort,
 authMethod:'scram-sha-256',persistent:true,onLog:()=>{},
 postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=']
});
let web,started=false,stopping;
function stop(){
 return stopping??=(async()=>{
  try{if(web)await web.stop();}
  finally{
   try{if(started)await pg.stop();}
   finally{await rm(directory,{force:true,recursive:true});}
  }
 })();
}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{void stop().catch(console.error);});
try{
 await pg.initialise();await pg.start();started=true;
 const owner=pg.getPgClient('postgres','127.0.0.1');await owner.connect();
 try{
  for(const name of ['schema.sql','account-schema.sql'])await owner.query(await readFile(new URL(name,import.meta.url),'utf8'));
  await owner.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+password+"'");
  await owner.query(await readFile(new URL('runtime-grants.sql',import.meta.url),'utf8'));
 }finally{await owner.end();}
 const pool=new Pool({user:'snake_runtime',password,host:'127.0.0.1',port:dbPort,database:'postgres',max:5,statement_timeout:5000});
 web=makeUnifiedServer({accounts:makePostgresAccounts(pool,{onError:console.error}),roundOptions:{seconds:4,countdown:.65}});
 web.listen(Number(process.env.PORT??4173),'127.0.0.1');
 await once(web,'listening');
 console.log('Local synthetic Snake + PostgreSQL preview: http://127.0.0.1:'+web.address().port+'/profile');
}catch(error){try{await stop();}finally{throw error;}}
