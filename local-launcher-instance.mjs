// Local launcher coordination only. The gameplay and hosting servers do not
// expose the proof endpoint or share this separate SQLite lease.
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {open,rename,rm,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const LOOPBACK='127.0.0.1';
const MARKER='launcher-address-v1.json';
const ID_PATH='/local-instance-proof';
const CHALLENGE='x-snake-instance-challenge';
const PROOF='x-snake-instance-proof';
const HEX=/^[a-f0-9]{64}$/;
const NONCE=/^[a-f0-9]{32}$/;
const port=x=>Number.isInteger(x)&&x>0&&x<=65535;
const loopbackUrl=p=>'http://'+LOOPBACK+':'+p+'/';
const proof=(key,nonce,p)=>createHmac('sha256',Buffer.from(key,'hex'))
 .update('snake-launcher-v1\n'+nonce+'\n'+p).digest('hex');

function tryLease(data){
 const db=new DatabaseSync(join(data,'launcher-instance-v1.sqlite'));
 try{
  db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE;');
  return db;
 }catch(error){
  db.close();
  if(error.errcode===5||error.errcode===6)return null;
  throw error;
 }
}

async function marker(data){
 let fd;
 try{
  fd=await open(join(data,MARKER),constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  const info=await fd.stat();
  if(!info.isFile()||info.size<1||info.size>1024)return null;
  const bytes=Buffer.alloc(1025), read=await fd.read(bytes,0,bytes.length,0);
  if(read.bytesRead!==info.size)return null;
  const row=JSON.parse(bytes.subarray(0,read.bytesRead).toString('utf8'));
  if(row?.v!==1||!port(row.port)||!port(row.proofPort)||row.port===row.proofPort||
     !(row.requested===0||port(row.requested))||typeof row.key!=='string'||!HEX.test(row.key))return null;
  return row;
 }catch{return null;}
 finally{await fd?.close();}
}

async function verify(row){
 if(!row)return false;
 const nonce=randomBytes(16).toString('hex');
 try{
  const response=await fetch(loopbackUrl(row.proofPort)+ID_PATH.slice(1),{
   redirect:'error',headers:{[CHALLENGE]:nonce},signal:AbortSignal.timeout(250)
  });
  const result=response.headers.get(PROOF);
  if(response.status!==204){void response.body?.cancel().catch(()=>{});return false;}
  return typeof result==='string'&&HEX.test(result)&&
   timingSafeEqual(Buffer.from(result,'hex'),Buffer.from(proof(row.key,nonce,row.port),'hex'));
 }catch{return false;}
}

export async function acquireLauncherSlot(data){
 const deadline=performance.now()+2200;
 do{
  const lease=tryLease(data);
  if(lease){
   let previous;
   try{previous=await marker(data);}catch(error){lease.close();throw error;}
   return {lease,previous};
  }
  const row=await marker(data);
  if(await verify(row))return {url:loopbackUrl(row.port)};
  await delay(80);
 }while(performance.now()<deadline);
 throw new Error('Другой запуск в этой папке ещё открывается или закрывается. Подожди немного и запусти игру снова.');
}

function stopProof(server){
 return new Promise(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
}

export async function publishLauncher(data,gamePort,requested){
 const key=randomBytes(32).toString('hex');
 const server=createServer({requestTimeout:1200,headersTimeout:1200,keepAliveTimeout:500},(req,res)=>{
  const nonce=req.headers[CHALLENGE];
  if(req.method!=='GET'||req.url!==ID_PATH||typeof nonce!=='string'||!NONCE.test(nonce)){
   res.writeHead(404,{'connection':'close','cache-control':'no-store'});res.end();return;
  }
  res.writeHead(204,{'connection':'close','cache-control':'no-store',[PROOF]:proof(key,nonce,gamePort)});
  res.end();
 });
 server.maxConnections=8;
 await new Promise((ok,no)=>{
  const ready=()=>{server.off('error',no);ok();};
  server.once('error',no);
  server.listen(0,LOOPBACK,ready);
 });
 const temp=join(data,MARKER+'.'+randomBytes(8).toString('hex')+'.tmp');
 try{
  await writeFile(temp,JSON.stringify({v:1,port:gamePort,requested,proofPort:server.address().port,key}),{flag:'wx',mode:0o600});
  await rename(temp,join(data,MARKER));
 }catch(error){
  await stopProof(server);
  await rm(temp,{force:true});
  throw error;
 }
 return ()=>stopProof(server);
}
