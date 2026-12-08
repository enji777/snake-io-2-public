import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const source=fileURLToPath(new URL('../../',import.meta.url));
export async function bounded(promise,limit,label){
 let timer;
 try{
  return await Promise.race([promise,new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error(label)),limit);
  })]);
 }finally{clearTimeout(timer);}
}

export function launch(project,cwd){
 // Stock entry point on a random loopback port, without opening a browser.
 const child=spawn(process.execPath,[join(project,'launcher.mjs')],{
  cwd,env:{...process.env,PORT:'0',SNAKE_NO_OPEN:'1',SNAKE_LOCAL_ACCOUNT_EXPORT:'0'},
  stdio:['ignore','pipe','pipe']
 });
 let stdout='',stderr='',base;
 const closed=new Promise((resolve,reject)=>{
  child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,stdout,stderr}));
 });
 // Observe the child output, not a separately started server.
 const listening=new Promise(resolve=>{
  child.stdout.setEncoding('utf8');child.stdout.on('data',part=>{
   stdout+=part;
   if(!base&&(base=/Змейка\.io готова: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(stdout)?.[1]))resolve(base);
  });
  child.stderr.setEncoding('utf8');child.stderr.on('data',part=>stderr+=part);
 });
 return {child,closed,async ready(){
  return bounded(Promise.race([listening,closed.then(()=>{throw Error('launcher closed before startup');})]),
   8000,'launcher did not announce loopback startup');
 },async stop(signal='SIGTERM'){
  assert.equal(child.kill(signal),true);
  return bounded(closed,9000,'launcher did not terminate after draining');
 }};
}

const password='synthetic-launcher-sigterm-147';
export function client(base){
 const call=(path,{cookie,token,data,method=data===undefined?'GET':'POST'}={})=>
  fetch(base+path,{method,signal:AbortSignal.timeout(18000),
   headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),
    ...(data===undefined?{}:{'content-type':'application/json'})},
   body:data===undefined?undefined:JSON.stringify(data)});
 const register=async username=>{
  const result=await call('api/account/register',{data:{username,password}});
  assert.equal(result.status,201);
  return {...await result.json(),cookie:result.headers.get('set-cookie').split(';',1)[0]};
 };
 const op=(p,name,options={})=>call('room/'+p.room+'/'+name,{token:p.token,...options});
 const enter=async cookie=>{
  const result=await call('room',{cookie,data:{mode:'timed',arena:'night'}});
  assert.equal(result.status,201);return result.json();
 };
 const start=async p=>{
  const result=await op(p,'start-round',{method:'POST'});
  assert.equal(result.status,200);await result.arrayBuffer();
 };
 const watch=async p=>{
  const response=await op(p,'stream');assert.equal(response.status,200);
  const reader=response.body.getReader(),d=new TextDecoder();let text='';
  return {
   async phase(phase){
    for(;;){
     const n=text.indexOf('\n\n');
     if(n<0){
      const {done,value}=await reader.read();
      assert.equal(done,false,'SSE closed before the necessary game frame');
      text+=d.decode(value,{stream:true});continue;
     }
     const event=text.slice(0,n);text=text.slice(n+2);
     if(event.startsWith('event: heartbeat')){
      const result=await op(p,'heartbeat',{data:JSON.parse(event.split('\ndata: ')[1])});
      assert.equal(result.status,200);await result.arrayBuffer();
     }
     if(event.startsWith('event: snapshot')){
      const snapshot=JSON.parse(event.split('\ndata: ')[1]);
      if(snapshot.round?.phase===phase)return snapshot;
     }
    }
   }
  };
 };
 const history=async cookie=>{
  const result=await call('api/account/matches',{cookie});assert.equal(result.status,200);
  return (await result.json()).matches;
 };
 const balance=async cookie=>{
  const result=await call('api/account/me',{cookie});assert.equal(result.status,200);
  return (await result.json()).balance;
 };
 return {call,register,enter,start,op,watch,history,balance};
}

