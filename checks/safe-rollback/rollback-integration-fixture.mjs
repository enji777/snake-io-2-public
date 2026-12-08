import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once,on} from 'node:events';
import {readdir,readFile,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const runtimeCode=async root=>{
  const paths=['server.mjs'];
  async function walk(prefix){
    for(const entry of await readdir(join(root,prefix),{withFileTypes:true})){
      if(entry.name==='node_modules')continue;
      // Include all files in app directories, even harmless tests/docs. No
      // external links or dependencies in this owned SQLite runtime path.
      const path=prefix+'/'+entry.name;
      if(entry.isDirectory())await walk(path);
      else if(entry.isFile())paths.push(path);
      else throw Error('unexpected_runtime_tree_entry');
    }
  }
  for(const name of ['accounts','online','unified','dist','staging'])await walk(name);
  return paths.sort();
};

export async function runtimeDigest(path){
  const root=await realpath(path);
  const aggregate=createHash('sha256');
  for(const file of await runtimeCode(root)){
    const content=await readFile(join(root,file));
    aggregate.update(file+'\0'+createHash('sha256').update(content).digest('hex')+'\n');
  }
  return aggregate.digest('hex');
}

const self=fileURLToPath(import.meta.url);
if(process.argv[2]==='--fixture-rollback-child'){
  const [role,dbPath,rootArg]=process.argv.slice(3);
  const root=resolve(rootArg);
  const digest=await runtimeDigest(root);
  const {makeUnifiedServer}=await import(pathToFileURL(join(root,'server.mjs')).href);
  const app=makeUnifiedServer({dbPath,...(role==='rejected'?{
    privateReadiness:true,readinessAuthorityAvailable:()=>false
  }:{})});
  process.on('message',async msg=>{
    if(msg!=='stop')return;
    try{
      await app.stop();
      process.disconnect();
    }catch(error){console.error(error.message);process.exitCode=1;process.disconnect();}
  });
  app.listen(0,'127.0.0.1',()=>process.send({port:app.address().port,digest}));
}

export function startRollbackChild({role,dbPath,root,signal}){
  const child=fork(self,['--fixture-rollback-child',role,dbPath,root],{execArgv:[],stdio:['ignore','ignore','inherit','ipc']});
  const exit=once(child,'close').catch(()=>[-1,'spawn_error']);
  const ready=(async()=>{
    for await(const [msg] of on(child,'message',{signal}))return msg;
  })();
  return {
    pid:child.pid,ready,exit,
    async stop(){
      child.send('stop');return exit;
    },
    async cleanup(){
      if(child.exitCode===null&&child.signalCode===null)child.kill();
      await exit;
    }
  };
}
