import {fork} from 'node:child_process';
import {once,on} from 'node:events';
import {createServer,request} from 'node:http';
import {fileURLToPath} from 'node:url';
import {makeUnifiedServer} from '../../server.mjs';

const loopback='127.0.0.1';
const self=fileURLToPath(import.meta.url);
if(process.argv[2]==='--fixture-owned-child'){
  const app=makeUnifiedServer({dbPath:process.argv[3],roundOptions:{seconds:2.2,countdown:.15}});
  process.on('message',async activity=>{
    const {action,id}=activity;
    try{
      if(action==='drain'){
        const drained=app.beginDrain({timeoutMs:8000});
        process.send({id,status:'accepted'});
        process.send({id,status:'complete',result:await drained});
      }else if(action==='stop'){
        await app.stop({flushFinals:true});
        process.send({id,status:'complete'},()=>process.disconnect());
      }
    }catch(error){process.send({id,status:'failed',error:error.message});}
  });
  app.listen(0,loopback,()=>process.send({status:'ready',port:app.address().port}));
}

export function launchOwned(db,signal){
  const child=fork(self,['--fixture-owned-child',db],{execArgv:[],stdio:['ignore','ignore','inherit','ipc']});
  const exit=once(child,'close').catch(()=>[-1,'spawn_error']);
  let next=0;
  async function message(id,status){
    for await(const [msg] of on(child,'message',{signal})){
      if(msg.id!==id)continue;
      if(msg.status==='failed')throw Error('owned_child: '+msg.error);
      if(msg.status===status)return msg;
    }
  }
  const startup=message(undefined,'ready').then(x=>x.port);
  return {
    pid:child.pid,
    exit,
    startup,
    beginDrain(){
      const id=++next;
      const fenced=message(id,'accepted');
      const completion=message(id,'complete').then(reply=>reply.result);
      child.send({action:'drain',id});
      return {fenced,completion};
    },
    async stop(){
      const id=++next;
      const completion=message(id,'complete');
      child.send({action:'stop',id});
      await completion;
      return exit;
    },
    async cleanup(){
      if(child.exitCode===null&&child.signalCode===null)child.kill();
      await exit;
    }
  };
}

export async function makeFixtureIngress(route){

  const server=createServer((req,res)=>{
    const {origin,instance}=route();
    if(origin===null){
      res.writeHead(503,{'content-type':'application/json','x-fixture-upstream':'parked'});
      res.end(JSON.stringify({error:'cutover_parked'}));return;
    }
    const {port}=new URL(origin);
    const upstream=request({hostname:loopback,port,path:req.url,method:req.method,headers:req.headers},backend=>{
      res.writeHead(backend.statusCode,{...backend.headers,'x-fixture-upstream':instance});
      res.flushHeaders();
      backend.pipe(res);
      backend.on('error',()=>res.destroy());
    });
    upstream.on('error',()=>{
      if(!res.headersSent)res.writeHead(502,{'x-fixture-upstream':instance});
      res.end();
    });
    res.once('close',()=>upstream.destroy());
    req.pipe(upstream);
  });
  server.listen(0,loopback);
  await once(server,'listening');
  return {
    base:'http://'+loopback+':'+server.address().port+'/',
    async close(){
      const closed=new Promise(resolve=>server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
  };
}
